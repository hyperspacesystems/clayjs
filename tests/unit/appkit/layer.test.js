/**
 * @jest-environment jsdom
 */
// Dragging things on a stage (src/appkit/objects/layer.js), with a stage of 1280 by 720 shown at half
// its size and 100 pixels from the corner of the window. jsdom has no layout, so what a person sees is
// checked in a browser. Here: what the app is asked to show, and what it is told at the end.
import { jest } from "@jest/globals";
import { createCommands } from "../../../src/appkit/commands.js";
import { createObjectLayer } from "../../../src/appkit/objects/layer.js";

const at = (x, y, w, h, r = 0) => ({ x, y, w, h, r });
function stageOf(things, { platform = "MacIntel" } = {}) {
  document.body.innerHTML = "<div id=stage></div><div id=overlay></div>";
  const [stage, overlay] = [document.getElementById("stage"), document.getElementById("overlay")];
  const list = Object.entries(things).map(([id, { locked = false, group = null, ratio = false, line = false, open = false, ...box }]) => {
    const el = document.createElement("div");
    el.append(document.createElement("p"));
    stage.append(el);
    return { id, el, locked, group, ratio, line, open, box };
  });
  const app = { preview: jest.fn(), commit: jest.fn(), open: jest.fn() };
  const commands = createCommands({ platform });
  const layer = createObjectLayer({
    stage, overlay, ...app, commands, newGroup: () => "new",
    objects: () => list,
    box: (id) => list.find((one) => one.id === id).box,
    frame: () => at(0, 0, 1280, 720),
    toStage: (x, y) => ({ x: (x - 100) * 2, y: (y - 100) * 2 }),
  });
  const el = (id) => (id === null ? stage : (overlay.querySelector('[data-handle="' + id + '"]') ?? list.find((one) => one.id === id).el.firstChild));
  const send = (type, target, [x, y], keys = {}) => target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: type === "pointermove" ? 1 : 0, ...keys }), { pointerId: 1, pointerType: keys.pointerType ?? "mouse" }));
  // Places are the stage's own here, so a test reads like the boxes do. Even numbers: a mouse event in
  // jsdom has whole pixels, and the stage is shown at half its size.
  const px = ([x, y]) => [100 + x / 2, 100 + y / 2];
  const drag = (id, from, to, { keys, drop = true } = {}) => {
    send("pointerdown", el(id), px(from), keys);
    send("pointermove", window, px([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), keys);
    send("pointermove", window, px(to), keys);
    if (drop) send("pointerup", window, px(to), keys);
  };
  const click = (id, keys) => (send("pointerdown", el(id), px([0, 0]), keys), send("pointerup", window, px([0, 0]), keys));
  const shown = () => [...overlay.querySelectorAll("[data-handle]:not([hidden])")].map((one) => one.dataset.handle).sort();
  // The boxes after the last thing the app was told, which has only what changed.
  const after = () => Object.fromEntries(app.commit.mock.calls.at(-1)[0].map((change) => [change.id, { ...list.find(({ id }) => id === change.id).box, ...change.box }]));
  return { ...app, layer, list, stage, overlay, drag, click, send, el, px, shown, after, commands, last: () => app.commit.mock.calls.at(-1) };
}
const free = { metaKey: true };

test("a drag shows the thing where it is and tells the app once, at the end", () => {
  const { drag, preview, commit, last } = stageOf({ a: at(100, 100, 200, 100) });
  drag("a", [150, 150], [258, 190], { keys: free, drop: false });
  expect(preview.mock.calls.at(-1)[0]).toEqual({ a: at(208, 140, 200, 100) });
  expect(commit).not.toHaveBeenCalled();
  window.dispatchEvent(Object.assign(new MouseEvent("pointerup"), { pointerId: 1 }));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(last()).toEqual([[{ id: "a", box: { x: 208, y: 140 } }], "move"]);
  expect(preview.mock.calls.at(-1)[0]).toEqual({});
});

// Bug it catches: a click that shakes by a pixel moves the thing, and makes a step for undo.
test("a click moves nothing", () => {
  const { drag, commit, preview, layer } = stageOf({ a: at(100, 100, 200, 100) });
  drag("a", [150, 150], [154, 152]);
  expect(layer.selection.ids()).toEqual(["a"]);
  expect(commit).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
});

test("Escape during a drag puts everything back and tells the app nothing", () => {
  const { drag, commit, preview, send, el } = stageOf({ a: at(100, 100, 200, 100) });
  drag("a", [150, 150], [400, 400], { drop: false });
  const heard = jest.fn();
  document.body.addEventListener("keydown", heard);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(heard).not.toHaveBeenCalled();
  expect(preview.mock.calls.at(-1)[0]).toEqual({});
  send("pointermove", window, [500, 500]);
  send("pointerup", window, [500, 500]);
  expect(commit).not.toHaveBeenCalled();
});

test("several things move together, and what is locked stays", () => {
  const { drag, layer, last, commit } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100), c: { ...at(600, 0, 100, 100), locked: true } });
  layer.selection.set(["a", "b", "c"]);
  drag("a", [50, 50], [90, 80], { keys: free });
  expect(last()[0]).toEqual([{ id: "a", box: { x: 40, y: 30 } }, { id: "b", box: { x: 340, y: 30 } }]);
  commit.mockClear();
  drag("c", [650, 50], [700, 90], { keys: free });
  expect(commit).not.toHaveBeenCalled();
});

// Bug it catches: with a locked photo over the whole slide nobody can draw a box around things any more.
test("a click selects a locked thing, and a drag that starts on it draws a box around others", () => {
  const { drag, click, layer } = stageOf({ photo: { ...at(0, 0, 1280, 720), locked: true }, a: at(100, 100, 100, 100) });
  click("photo");
  expect(layer.selection.ids()).toEqual(["photo"]);
  drag("photo", [50, 50], [150, 150]);
  expect(layer.selection.ids()).toEqual(["a"]);
});

test("a thing snaps to another one with a line to show it, and to nothing while Command or Ctrl is down", () => {
  const { drag, overlay, preview } = stageOf({ a: at(100, 100, 200, 100), b: at(500, 400, 90, 90) });
  drag("a", [150, 150], [546, 164], { drop: false });
  expect(preview.mock.calls.at(-1)[0].a).toMatchObject({ x: 500, y: 114 });
  expect(overlay.querySelectorAll(".guide")).toHaveLength(1);
  window.dispatchEvent(Object.assign(new MouseEvent("pointercancel"), { pointerId: 1 }));
  expect(overlay.querySelectorAll(".guide")).toHaveLength(0);
  drag("a", [150, 150], [546, 164], { keys: free, drop: false });
  expect(preview.mock.calls.at(-1)[0].a).toMatchObject({ x: 496, y: 114 });
});

test("a handle resizes, several things keep their shape, and nothing gets too small to take hold of", () => {
  const { drag, click, layer, last, after } = stageOf({ a: at(100, 100, 200, 100), b: at(300, 200, 100, 100) });
  click("a");
  drag("e", [300, 150], [370, 190]);
  expect(last()).toEqual([[{ id: "a", box: { w: 270 } }], "resize"]);
  drag("e", [300, 150], [-900, 150]);
  expect(after().a).toMatchObject({ x: 100, w: 16 });
  layer.selection.set(["a", "b"]);
  drag("se", [400, 300], [700, 500]);
  const twice = { a: at(100, 100, 400, 200), b: at(500, 300, 200, 200) };
  expect(after()).toEqual(twice);
  drag("s", [250, 300], [250, 500]);
  expect(Object.values(after()).map(({ w, h }) => [w, h])).toEqual(Object.values(twice).map(({ w, h }) => [w, h]));
});

test("a side that is dragged snaps to other things, but not on a turned box", () => {
  const { drag, click, after, list, overlay } = stageOf({ a: at(100, 100, 200, 100), b: at(500, 400, 90, 90) });
  click("a");
  drag("e", [300, 150], [494, 150], { drop: false });
  expect(overlay.querySelectorAll(".guide")).toHaveLength(1);
  window.dispatchEvent(Object.assign(new MouseEvent("pointerup"), { pointerId: 1 }));
  expect(after().a).toMatchObject({ x: 100, w: 400 });
  drag("s", [200, 200], [200, 394]);
  expect(after().a).toMatchObject({ y: 100, h: 300 });
  list[0].box = at(100, 100, 200, 100, 0.5);
  drag("e", [300, 150], [494, 150]);
  expect(after().a.w).toBeCloseTo(394, 0);
});

test("a picture keeps its shape from a corner, Shift sets it free, and a text box is the other way around", () => {
  const { drag, click, after } = stageOf({ photo: { ...at(100, 100, 200, 100), ratio: true }, text: at(600, 400, 200, 100) });
  const shape = () => Object.values(after())[0].w / Object.values(after())[0].h;
  const keys = { ...free, shiftKey: true };
  click("photo");
  drag("se", [300, 200], [400, 210], { keys: free });
  expect(shape()).toBeCloseTo(2);
  drag("se", [300, 200], [400, 210], { keys });
  expect(shape()).toBeCloseTo(300 / 110);
  drag("e", [300, 150], [400, 150], { keys: free });
  expect(shape()).toBeCloseTo(3);
  click("text");
  drag("se", [800, 500], [900, 510], { keys });
  expect(shape()).toBeCloseTo(2);
  drag("se", [800, 500], [900, 510], { keys: free });
  expect(shape()).toBeCloseTo(300 / 110);
});

test("a side too short for a handle in its middle has none", () => {
  const { click, shown } = stageOf({ wide: at(100, 100, 400, 40), post: at(600, 100, 40, 400) });
  const sides = (id) => (click(id), shown().filter((name) => name.length === 1));
  expect(sides("wide")).toEqual(["n", "s"]);
  expect(sides("post")).toEqual(["e", "w"]);
});

// Bug it catches: on a phone the handles lie over a title, so it cannot be moved or opened any more.
test("handles leave the middle of a thing free, for a finger too", () => {
  window.matchMedia = () => ({ matches: true });
  const { click, shown, overlay } = stageOf({ title: at(100, 100, 600, 60), card: at(100, 300, 400, 200) });
  const reach = (name) => overlay.querySelector(`[data-handle="${name}"]`).style.getPropertyValue("--reach");
  click("title");
  expect(shown()).toEqual(["ne", "nw", "se", "sw", "turn"]);
  expect(reach("nw")).toBe("-22px -22px -7.5px -22px");
  click("card");
  expect(shown()).toHaveLength(9);
  expect(reach("e")).toBe("-22px -22px -22px -22px");
  delete window.matchMedia;
});

test("the round handle turns, and Shift turns to every 15 degrees of the thing itself", () => {
  const { drag, click, last } = stageOf({ a: at(100, 100, 200, 200, 10) });
  click("a");
  drag("turn", [200, 50], [350, 200]);
  expect(last()[1]).toBe("turn");
  expect(last()[0][0].box.r).toBeCloseTo(100);
  drag("turn", [200, 50], [350, 190], { keys: { shiftKey: true } });
  expect(last()[0][0].box.r).toBeCloseTo(90);
});

// Bug it catches: Shift on a thing that is chosen takes it out of the selection, so the drag moves nothing.
test("Shift while moving keeps to one direction, also against a snap, and Shift without a drag takes away", () => {
  const { drag, click, last, layer } = stageOf({ a: at(100, 100, 200, 100), b: at(700, 104, 90, 90) });
  click("a");
  drag("a", [150, 150], [260, 160], { keys: { shiftKey: true } });
  expect(last()[0]).toEqual([{ id: "a", box: { x: 210 } }]);
  expect(layer.selection.ids()).toEqual(["a"]);
  click("a", { shiftKey: true });
  expect(layer.selection.ids()).toEqual([]);
});

// Bug it catches: a number that is applied by the press itself leaves the rest of the screen undrawn.
test("something can change while the mouse is down on an empty spot", () => {
  const { layer, send, el, px } = stageOf({ a: at(100, 100, 200, 100) });
  send("pointerdown", el(null), px([900, 600]));
  expect(() => layer.refresh()).not.toThrow();
  send("pointerup", window, px([900, 600]));
});

test("a box dragged from an empty spot selects what it touches", () => {
  const { drag, layer, commit, overlay } = stageOf({ a: at(100, 100, 100, 100), b: at(400, 100, 100, 100), c: at(900, 500, 100, 100) });
  drag(null, [50, 50], [410, 150], { drop: false });
  expect(overlay.querySelectorAll(".area")).toHaveLength(1);
  expect(layer.selection.ids()).toEqual(["a", "b"]);
  window.dispatchEvent(Object.assign(new MouseEvent("pointerup"), { pointerId: 1 }));
  expect(overlay.querySelectorAll(".area")).toHaveLength(0);
  expect(commit).not.toHaveBeenCalled();
});

// Bug it catches: a box drawn too far and back again with Shift down keeps what it does not touch any more.
test("a box dragged with Shift adds to what was chosen, and only what it touches at the end", () => {
  const { layer, send, el, px } = stageOf({ a: at(100, 100, 100, 100), b: at(400, 100, 100, 100), c: at(900, 500, 100, 100) });
  layer.selection.set(["c"]);
  const keys = { shiftKey: true };
  send("pointerdown", el(null), px([50, 50]), keys);
  send("pointermove", window, px([450, 150]), keys);
  expect(layer.selection.ids()).toEqual(["a", "b", "c"]);
  send("pointermove", window, px([150, 150]), keys);
  send("pointerup", window, px([150, 150]), keys);
  expect(layer.selection.ids()).toEqual(["a", "c"]);
});

// Bug it catches: Ctrl and a click on a Mac starts a drag, and letting go leaves one thing of several.
test("a right click keeps several chosen things, chooses another one, and never moves anything", () => {
  const { layer, send, el, px, commit } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100), c: at(600, 0, 100, 100) });
  layer.selection.set(["a", "b"]);
  send("pointerdown", el("a"), px([50, 50]), { ctrlKey: true });
  send("contextmenu", el("a"), px([50, 50]), { ctrlKey: true });
  send("pointerup", window, px([90, 90]), { ctrlKey: true });
  expect(layer.selection.ids()).toEqual(["a", "b"]);
  send("contextmenu", el("c"), px([650, 50]));
  expect(layer.selection.ids()).toEqual(["c"]);
  expect(commit).not.toHaveBeenCalled();
});

test("a double click opens one thing for editing, in a group too, and nothing that is locked", () => {
  const { click, send, el, open } = stageOf({ a: { ...at(0, 0, 100, 100), group: "g" }, b: { ...at(300, 0, 100, 100), group: "g" }, c: { ...at(600, 0, 100, 100), locked: true } });
  for (const id of ["a", "c"]) {
    click(id);
    click(id);
    send("dblclick", el(id), [0, 0]);
  }
  expect(open.mock.calls).toEqual([["a"]]);
});

// Bug it catches: a click to place the caret in words that are being typed starts a drag.
test("the words somebody is typing in keep the pointer", () => {
  const { drag, el, commit } = stageOf({ a: at(100, 100, 200, 100) });
  Object.defineProperty(el("a"), "isContentEditable", { value: true });
  drag("a", [150, 150], [400, 400]);
  expect(commit).not.toHaveBeenCalled();
});

// Bug it catches: a coworker's change draws the slide again, and what somebody is dragging jumps back.
test("a drag goes on when the app draws its things again", () => {
  const { drag, layer, preview } = stageOf({ a: at(100, 100, 200, 100) });
  drag("a", [150, 150], [250, 190], { keys: free, drop: false });
  preview.mockClear();
  layer.refresh();
  expect(preview.mock.calls).toEqual([[{ a: at(200, 140, 200, 100) }]]);
});

// Bug it catches: a coworker deletes or locks the thing somebody is dragging, and the drop brings it back.
test("a thing that a coworker takes away or locks during a drag is left out at the end", () => {
  const { drag, layer, list, commit, last, send } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100), c: at(600, 0, 100, 100) });
  layer.selection.set(["a", "b", "c"]);
  drag("a", [50, 50], [90, 80], { keys: free, drop: false });
  list.splice(1, 1);
  list[1].locked = true;
  send("pointerup", window, [0, 0]);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(last()[0].map(({ id }) => id)).toEqual(["a"]);
});

// Bug it catches: a thing snaps back to where it was, and Undo then seems to do nothing.
test("a drag that ends where it began tells the app nothing", () => {
  const { drag, commit, preview } = stageOf({ a: at(100, 100, 200, 100), b: at(100, 400, 200, 100) });
  drag("a", [150, 150], [160, 150]);
  expect(commit).not.toHaveBeenCalled();
  expect(preview).toHaveBeenLastCalledWith({});
});

test("the handles follow an arrow key, and are gone after Lock", () => {
  const { click, shown, overlay, commands, list, commit } = stageOf({ a: at(100, 100, 200, 100) });
  commit.mockImplementation(([{ box, locked }]) => Object.assign(list[0], { box: { ...list[0].box, ...box }, locked: locked ?? false }));
  click("a");
  const left = () => parseFloat(overlay.querySelector('[data-handle="nw"]').style.left);
  const before = left();
  commands.run("nudge-right");
  expect(left()).toBe(before + 5);
  commands.run("lock");
  expect(shown()).toEqual([]);
});

test("a line is pulled by its two ends, and Shift turns it to every 15 degrees", () => {
  const { click, drag, shown, after } = stageOf({ a: { ...at(200, 299, 400, 2), line: true }, b: at(800, 500, 100, 100) });
  click("a");
  expect(shown()).toEqual(["end", "start"]);
  drag("end", [600, 300], [796, 494]);
  expect(after().a.w).toBeCloseTo(Math.hypot(600, 200));
  expect(after().a.r).toBeCloseTo((Math.atan2(200, 600) * 180) / Math.PI);
  drag("start", [200, 300], [300, 290], { keys: { shiftKey: true } });
  expect(after().a.x).toBeCloseTo(600 - Math.hypot(300, 10) * Math.cos(Math.atan2(10, 300)));
  expect(after().a).toMatchObject({ h: 2, y: 299, r: 0 });
});

// Bug it catches: the corner of a line of 2 units makes it 16 thick, or 3200 long.
test("a thing that is thinner than the smallest size stays as thin", () => {
  const { click, drag, after } = stageOf({ bar: at(100, 300, 400, 2), other: at(100, 500, 400, 2) });
  click("bar");
  drag("se", [500, 302], [520, 302], { keys: free });
  expect(after().bar).toMatchObject({ w: 420, h: 2 });
  drag("se", [500, 302], [520, 302], { keys: { ...free, shiftKey: true } });
  expect(after().bar.w).toBeCloseTo(420, 0);
});

test("a picture that is pulled by its corner stops at the edge of the stage", () => {
  const { click, drag, after } = stageOf({ photo: { ...at(0, 0, 640, 320), ratio: true } });
  click("photo");
  drag("se", [640, 320], [1274, 636]);
  expect(after().photo).toMatchObject({ w: 1280, h: 640 });
});

// Bug it catches: the menu of a Mac takes the end of a press, and the thing then follows the mouse for good.
test("a drag ends when the button is up, and only its own pointer can take it back", () => {
  const { click, drag, send, commit, preview } = stageOf({ a: at(100, 100, 200, 100) });
  drag("a", [150, 150], [250, 190], { drop: false });
  window.dispatchEvent(Object.assign(new MouseEvent("pointercancel"), { pointerId: 2 }));
  expect(preview.mock.calls.at(-1)[0]).not.toEqual({});
  send("pointermove", window, [300, 300], { buttons: 0 });
  expect(preview.mock.calls.at(-1)[0]).toEqual({});
  send("pointerup", window, [300, 300]);
  expect(commit).not.toHaveBeenCalled();
});

test("a right click on a handle drags nothing and keeps what is chosen", () => {
  const { click, send, el, px, layer, commit } = stageOf({ a: at(100, 100, 200, 100) });
  click("a");
  send("pointerdown", el("se"), px([300, 200]), { ctrlKey: true });
  send("contextmenu", el("se"), px([300, 200]), { ctrlKey: true });
  send("pointermove", window, px([400, 300]));
  send("pointerup", window, px([400, 300]));
  expect(layer.selection.ids()).toEqual(["a"]);
  expect(commit).not.toHaveBeenCalled();
});

// Bug it catches: the Menu key says nothing about a place, and clears what somebody chose with Tab.
test("the Menu key opens the menu for what is chosen", () => {
  const { stage, layer, send } = stageOf({ a: at(100, 100, 200, 100) });
  layer.selection.set(["a"]);
  stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu" }));
  send("contextmenu", stage, [0, 0]);
  expect(layer.selection.ids()).toEqual(["a"]);
});

test("a finger that rolls a little still taps", () => {
  const { drag, commit } = stageOf({ a: at(100, 100, 200, 100) });
  drag("a", [150, 150], [168, 150], { keys: { pointerType: "touch" } });
  expect(commit).not.toHaveBeenCalled();
  drag("a", [150, 150], [168, 150]);
  expect(commit).toHaveBeenCalledTimes(1);
});

const finger = { pointerType: "touch" };

test("with Select more on, a tap adds a thing or takes it away, until nothing is chosen", () => {
  window.matchMedia = () => ({ matches: true });
  const { click, send, el, layer, commands, open } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100), c: at(600, 0, 100, 100) });
  delete window.matchMedia;
  expect(commands.can("select-more")).toBe(false);
  click("a", finger);
  commands.run("select-more");
  click("b", finger);
  click("c", finger);
  click("b", finger);
  expect(layer.selection.ids()).toEqual(["a", "c"]);
  click("b", finger);
  expect(open).not.toHaveBeenCalled();
  click(null, finger);
  expect([layer.selection.ids(), layer.adding]).toEqual([[], false]);
  click("a", finger);
  click("b", finger);
  expect(layer.selection.ids()).toEqual(["b"]);
});

// Bug it catches: the handles around all that is chosen lie over a small thing, and a tap there does nothing.
test("with Select more on, a tap on a handle goes to the thing under it, and a drag still resizes", () => {
  window.matchMedia = () => ({ matches: true });
  const { click, send, drag, overlay, layer, commands, commit, px } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 300, 100, 100) });
  delete window.matchMedia;
  click("a", finger);
  commands.run("select-more");
  click("b", finger);
  const corner = overlay.querySelector('[data-handle="nw"]');
  const tap = (...place) => (send("pointerdown", corner, px(place), finger), send("pointerup", window, px(place), finger));
  tap(-20, -20);
  expect(layer.selection.ids()).toEqual(["a", "b"]);
  drag("nw", [10, 10], [-90, -90], { keys: finger });
  expect(layer.selection.ids()).toEqual(["a", "b"]);
  expect(commit).toHaveBeenCalledTimes(1);
  tap(10, 10);
  expect(layer.selection.ids()).toEqual(["b"]);
});

test("there is no Select more where nobody has a finger on the screen", () => {
  expect(stageOf({ a: at(0, 0, 100, 100) }).commands.spec("select-more")).toBeNull();
});

// Bug it catches: on an iPhone nothing opens the menu of a thing, or lifting the finger presses its first row.
test("a finger that stays opens the menu, once, and lifting it presses nothing", () => {
  jest.useFakeTimers();
  const { send, el, px, stage, layer, commit } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100) });
  const menu = jest.fn();
  const row = jest.fn();
  stage.addEventListener("contextmenu", menu);
  document.body.addEventListener("click", row);
  const down = (id) => send("pointerdown", el(id), px([0, 0]), finger);
  const click = () => document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  down("b");
  jest.advanceTimersByTime(600);
  expect(menu).toHaveBeenCalledTimes(1);
  expect(layer.selection.ids()).toEqual(["b"]);
  send("contextmenu", el("b"), px([0, 0]));
  send("pointerup", window, px([0, 0]), finger);
  click();
  expect([menu.mock.calls.length, row.mock.calls.length]).toEqual([1, 0]);
  // The next press is one of its own, however soon it comes.
  send("pointerdown", document.body, px([0, 0]), finger);
  send("pointerup", document.body, px([0, 0]), finger);
  click();
  expect(row).toHaveBeenCalledTimes(1);
  // A short tap, a drag, and a browser that opens the menu by itself.
  down("a");
  send("pointerup", window, px([0, 0]), finger);
  jest.advanceTimersByTime(600);
  down("a");
  send("pointermove", window, px([80, 0]), finger);
  jest.advanceTimersByTime(600);
  send("pointerup", window, px([80, 0]), finger);
  expect(menu).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledTimes(1);
  down("a");
  send("contextmenu", el("a"), px([0, 0]));
  jest.advanceTimersByTime(600);
  expect(menu).toHaveBeenCalledTimes(2);
  jest.useRealTimers();
});

test("two quick taps open a thing once, also in a browser that makes a double click of them", () => {
  const { send, el, px, stage, open } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100) });
  const tap = (id) => ["pointerdown", "pointerup"].forEach((type) => send(type, el(id), px([0, 0]), finger));
  tap("a");
  tap("b");
  expect(open).not.toHaveBeenCalled();
  tap("b");
  expect(open.mock.calls).toEqual([["b"]]);
  // The stage has moved, so a browser on Android presses what lies there now. That closed the words again.
  const pressed = jest.fn();
  stage.addEventListener("mousedown", pressed);
  const went = ["mousedown", "mouseup", "click", "dblclick"].map((type) => send(type, type === "dblclick" ? el("b") : stage, px([0, 0])));
  expect([pressed.mock.calls.length, went.some(Boolean)]).toEqual([0, false]);
  tap("b");
  send("mousedown", stage, px([0, 0]));
  expect([pressed.mock.calls.length, open.mock.calls.length]).toEqual([1, 1]);
});

// Bug it catches: a title at the top of a slide that fills the screen cannot be turned on a phone.
test("the round handle is below a thing with no room above it, and inside one with no room at all", () => {
  const { click, overlay } = stageOf({ low: at(100, 300, 200, 100), top: at(100, 0, 200, 100), all: at(0, 0, 1280, 720) });
  overlay.getBoundingClientRect = () => ({ left: 100, top: 100, width: 640, height: 360 });
  const y = (id) => (click(id), parseFloat(overlay.querySelector('[data-handle="turn"]').style.top));
  expect([y("low"), y("top"), y("all")]).toEqual([150 - 24, 50 + 24, 24]);
});

// Bug it catches: with one thing chosen, two quick clicks with Shift on another one open the first.
test("a double click opens the thing it was on", () => {
  const { click, send, el, open } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100) });
  click("a");
  click("b", { shiftKey: true });
  click("b", { shiftKey: true });
  send("dblclick", el("b"), [0, 0], { shiftKey: true });
  expect(open).not.toHaveBeenCalled();
});

test("a link in the words of a thing is not followed, but one in open words is", () => {
  const { el, send } = stageOf({ a: at(0, 0, 100, 100) });
  expect(send("click", el("a"), [0, 0])).toBe(false);
  Object.defineProperty(el("a"), "isContentEditable", { value: true });
  expect(send("click", el("a"), [0, 0])).toBe(true);
});

test("a dragged box takes a turned line only where the line is", () => {
  const { drag, layer } = stageOf({ line: at(100, 300, 800, 2, 45), dot: at(700, 60, 40, 40) });
  drag(null, [680, 40], [760, 120]);
  expect(layer.selection.ids()).toEqual(["dot"]);
  drag(null, [480, 280], [520, 320]);
  expect(layer.selection.ids()).toEqual(["line"]);
});

test("Escape while a box is dragged brings back what was chosen", () => {
  const { drag, layer } = stageOf({ a: at(100, 100, 100, 100), b: at(600, 100, 100, 100) });
  layer.selection.set(["b"]);
  drag(null, [50, 50], [250, 250], { drop: false });
  expect(layer.selection.ids()).toEqual(["a"]);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  expect(layer.selection.ids()).toEqual(["b"]);
});

test("words that somebody types in have an outline and no handles over them", () => {
  const { click, layer, list, shown, overlay } = stageOf({ a: at(100, 100, 200, 100) });
  click("a");
  list[0].open = true;
  layer.refresh();
  expect(shown()).toEqual([]);
  expect(overlay.querySelectorAll(".outline")).toHaveLength(1);
});

test("Ctrl or Command and a click adds, as in other slide apps, except for the right click of a Mac", () => {
  for (const [platform, keys, ids] of [["Win32", { ctrlKey: true }, ["a", "b"]], ["MacIntel", { metaKey: true }, ["a", "b"]], ["MacIntel", { ctrlKey: true }, ["b"]]]) {
    const { click, layer } = stageOf({ a: at(0, 0, 100, 100), b: at(300, 0, 100, 100) }, { platform });
    click("a");
    click("b", keys);
    expect(layer.selection.ids()).toEqual(ids);
  }
});

test("a layer that is taken down leaves no command that moves things", () => {
  const { click, layer, commands, overlay } = stageOf({ a: at(0, 0, 100, 100) });
  click("a");
  layer.dispose();
  expect(["nudge-right", "select-all", "lock", "align-left"].filter((id) => commands.can(id))).toEqual([]);
  expect(overlay.childElementCount).toBe(0);
});
