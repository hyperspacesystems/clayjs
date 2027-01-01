// What menus and keys do with the chosen things on a stage (src/appkit/objects/arrange.js).
import { jest } from "@jest/globals";
import seedWindowHelpers from "../../helpers/seed-window.cjs";
import { createCommands } from "../../../src/appkit/commands.js";
import { defineArrange, reorder } from "../../../src/appkit/objects/arrange.js";
import { createSelection } from "../../../src/appkit/objects/selection.js";

const window_ = seedWindowHelpers.seedWindow({ name: "layer order", full: 4000, routine: 300 });
const at = (x, y, w, h, r = 0) => ({ x, y, w, h, r });

// An app that does what it is told, as Slides does.
function appOf(...things) {
  const list = things.map((one) => ({ locked: false, group: null, box: at(0, 0, 10, 10), ...one }));
  const commit = jest.fn((changes) => {
    for (const { id, box, ...props } of changes) {
      const one = list.find((each) => each.id === id);
      Object.assign(one, props, { box: { ...one.box, ...box } });
    }
  });
  const commands = createCommands({ platform: "MacIntel" });
  const selection = createSelection({ objects: () => list });
  const open = jest.fn();
  defineArrange({ commands, selection, commit, open, objects: () => list, box: (id) => list.find((one) => one.id === id).box, frame: () => at(0, 0, 1280, 720), newGroup: () => "new" });
  const press = (key, keys = {}) => commands.handleKey({ key, code: key, preventDefault() {}, ...keys });
  return { list, commit, commands, selection, open, press, last: () => commit.mock.calls.at(-1) };
}
const three = () => appOf({ id: "a", box: at(0, 0, 100, 100) }, { id: "b", box: at(300, 50, 100, 100) }, { id: "c", box: at(500, 90, 100, 100) });

// The layer order, by hand: take the thing out, and put it right in front of `after`.
function follow(ids, changes) {
  for (const { id, after } of changes) {
    ids = ids.filter((one) => one !== id);
    ids.splice(after === null ? 0 : ids.indexOf(after) + 1, 0, id);
  }
  return ids;
}

test("the chosen things go to the front, the back, or one step, and keep their own order", () => {
  const layers = [["a"], ["b"], ["c"], ["d"]];
  const go = (how, ...ids) => follow(layers.flat(), reorder(layers, ([id]) => ids.includes(id), how)).join("");
  expect(go("front", "a", "c")).toBe("bdac");
  expect(go("back", "b", "d")).toBe("bdac");
  expect(go("forward", "a", "b")).toBe("cabd");
  expect(go("backward", "c", "d")).toBe("acdb");
  expect(reorder(layers, ([id]) => id === "d", "front")).toEqual([]);
  expect(reorder(layers, ([id]) => id === "d", "forward")).toEqual([]);
});

// Bug it catches: a picture goes between a card and the words on it, because they are two things.
test("a step goes past a whole group", () => {
  const layers = [["photo"], ["card", "words"], ["d"]];
  expect(follow(layers.flat(), reorder(layers, ([id]) => id === "photo", "forward"))).toEqual(["card", "words", "photo", "d"]);
  expect(follow(layers.flat(), reorder(layers, ([id]) => id === "card", "front"))).toEqual(["photo", "d", "card", "words"]);
});

test("following the changes one by one gives the order, and only chosen things move", () => {
  for (const seed of window_.seeds) {
    let state = seed >>> 0;
    const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 5; i++) random();
    let made = 0;
    const layers = Array.from({ length: 1 + Math.floor(random() * 7) }, () => Array.from({ length: random() < 0.3 ? 2 : 1 }, () => "t" + made++));
    const chosen = new Set(layers.filter(() => random() < 0.4));
    const how = ["front", "back", "forward", "backward"][Math.floor(random() * 4)];
    const changes = reorder(layers, (layer) => chosen.has(layer), how);
    const got = follow(layers.flat(), changes);
    const moving = new Set([...chosen].flat());
    const said = `seed ${seed}, ${how}: ${layers.map((l) => (chosen.has(l) ? "*" : "") + l.join("+")).join(" ")} gave ${got.join(" ")}`;
    const only = (ids, yes) => ids.filter((id) => moving.has(id) === yes).join();
    if (changes.some(({ id }) => !moving.has(id))) throw new Error("a thing nobody chose was moved: " + said);
    if (only(got, true) !== only(layers.flat(), true) || only(got, false) !== only(layers.flat(), false)) throw new Error("things swapped among themselves: " + said);
    if (how === "front" && moving.size && !got.slice(-moving.size).every((id) => moving.has(id))) throw new Error("not at the front: " + said);
    if (how === "back" && !got.slice(0, moving.size).every((id) => moving.has(id))) throw new Error("not at the back: " + said);
  }
});

test("align and distribute tell the app only what moved, and are off when there is too little to do", () => {
  const { commands, selection, last, commit } = three();
  expect(commands.can("align-top")).toBe(false);
  selection.set(["a", "b"]);
  expect(commands.can("distribute-across")).toBe(false);
  selection.all();
  commands.run("align-top");
  expect(last()).toEqual([[{ id: "b", box: { y: 0 } }, { id: "c", box: { y: 0 } }], "align"]);
  commands.run("distribute-across");
  expect(last()).toEqual([[{ id: "b", box: { x: 250 } }], "distribute"]);
  commit.mockClear();
  commands.run("align-top");
  expect(commit).not.toHaveBeenCalled();
});

test("arrow keys move by 10 and with Shift by 1, and are left to the app when nothing is chosen", () => {
  const { press, selection, last } = three();
  expect(press("ArrowRight")).toBe(false);
  selection.set(["a"]);
  press("ArrowRight");
  expect(last()).toEqual([[{ id: "a", box: { x: 10 } }], "nudge"]);
  press("ArrowUp", { shiftKey: true });
  expect(last()[0][0].box).toEqual({ y: -1 });
});

test("a group is made, is one thing from then on, and is taken apart whole", () => {
  const { press, commands, selection, last, list } = three();
  selection.set(["a", "b"]);
  press("g", { metaKey: true });
  expect(last()).toEqual([[{ id: "a", group: "new" }, { id: "b", group: "new" }], "group"]);
  expect(commands.can("group")).toBe(false);
  selection.press("c");
  selection.press("a");
  expect(selection.ids()).toEqual(["a", "b"]);
  selection.again("a");
  press("g", { metaKey: true, shiftKey: true });
  expect(list.map(({ group }) => group)).toEqual([null, null, null]);
  expect(commands.can("ungroup")).toBe(false);
});

// Bug it catches: what somebody locked is moved by a key, or cannot be unlocked.
test("a locked thing stays in its place, and Lock is checked and takes the lock off", () => {
  const { press, commands, selection, commit, list, open } = three();
  selection.set(["a", "b"]);
  commands.run("lock");
  expect(list.map(({ locked }) => locked)).toEqual([true, true, false]);
  expect(commands.isChecked("lock")).toBe(true);
  commit.mockClear();
  expect(press("ArrowRight")).toBe(false);
  for (const id of ["align-left", "group", "order-front"]) expect(commands.can(id)).toBe(false);
  selection.set(["a"]);
  expect(press("Enter")).toBe(false);
  expect(open).not.toHaveBeenCalled();
  selection.set(["a", "c"]);
  expect(commands.isChecked("lock")).toBe(false);
  commands.run("lock");
  expect(commit.mock.calls).toEqual([[[{ id: "c", locked: true }], "lock"]]);
  commands.run("lock");
  expect(list.map(({ locked }) => locked)).toEqual([false, true, false]);
});

test("Tab goes through the things and then leaves the stage, Enter opens one, and Escape lets go", () => {
  const { press, selection, open } = three();
  for (const id of ["a", "b", "c"]) {
    expect(press("Tab")).toBe(true);
    expect(selection.ids()).toEqual([id]);
  }
  expect(press("Tab")).toBe(false);
  press("Enter");
  expect(open).toHaveBeenCalledWith("c");
  press("Tab", { shiftKey: true });
  expect(selection.ids()).toEqual(["b"]);
  expect(press("Escape")).toBe(true);
  expect(selection.ids()).toEqual([]);
  expect(press("Escape")).toBe(false);
});

test("the keys of the layer order are shown with arrows", () => {
  const { commands } = three();
  expect(commands.rows(["order-front", "order-backward"]).map(({ detail }) => detail)).toEqual(["⌘⇧↑", "⌘↓"]);
});
