/**
 * @jest-environment jsdom
 */
// Slides on a phone (src/slides/stage.js, app.js): two fingers, typing, and choosing several things without a
// keyboard. jsdom has no layout, so the sizes here are those of a phone that is 390 pixels wide, and what it
// looks like is checked in a browser.
import { expect, test } from "@jest/globals";
import { box, fillBrowser, settle, slide, startEditor } from "../../helpers/slides-app.js";

const DECK = slide("s1", "a", box("one", "a", "left:10%;top:10%;width:50%;height:20%", "First") + box("two", "b", "left:50%;top:50%;width:20%;height:10%", "Second") + '<div class="obj" hidden data-nosnippet data-id="s1n" data-pos="~" data-kind="notes"><p data-id="n1" data-pos="a">Say hello</p></div>') + slide("s2", "b", box("three", "a", "left:10%;top:10%;width:30%;height:20%", "Third"));

let app = null;
beforeAll(() => {
  fillBrowser();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 390 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  window.matchMedia = (query) => ({ matches: /coarse/.test(query), addEventListener() {}, removeEventListener() {} });
});
afterEach(() => {
  app?.dispose();
  app = null;
});
const start = () => (({ app } = startEditor(DECK)), app);
const shown = (el) => !el.hidden;
function finger(type, id, x, y, at = document.querySelector("[slides-now]")) {
  const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1 }), { pointerId: id, pointerType: "touch" });
  Object.defineProperty(event, "isPrimary", { value: id === 1 });
  at.dispatchEvent(event);
}

test("two fingers make the slide larger, and when it is as small as the screen it fits again", () => {
  const { stage } = start();
  const fit = stage.scale;
  expect(fit).toBeCloseTo(362 / 1280, 2);
  finger("pointerdown", 1, 100, 200);
  finger("pointerdown", 2, 200, 200);
  finger("pointermove", 2, 300, 200);
  expect(stage.scale).toBeCloseTo(fit * 2, 3);
  finger("pointerup", 2, 300, 200);
  finger("pointermove", 1, 20, 20);
  finger("pointerup", 1, 20, 20);
  expect(stage.scale).toBeCloseTo(fit * 2, 3);
  expect(stage.zoom).toBeCloseTo(fit * 2, 3);
  finger("pointerdown", 1, 100, 200);
  finger("pointerdown", 2, 300, 200);
  finger("pointermove", 2, 150, 200);
  finger("pointerup", 2, 150, 200);
  finger("pointerup", 1, 100, 200);
  expect([stage.zoom, stage.scale]).toEqual(["fit", fit]);
});

// Bug it catches: a second finger comes down while the first one drags, and the thing stays somewhere halfway.
test("a second finger gives up the drag of the first", () => {
  const { stage } = start();
  const before = stage.box("one");
  const at = stage.elementOf("one").firstChild;
  finger("pointerdown", 1, 60, 60, at);
  finger("pointermove", 1, 120, 120, at);
  expect(stage.elementOf("one").style.left).not.toBe("10%");
  finger("pointerdown", 2, 200, 200, at);
  finger("pointerup", 2, 200, 200, at);
  finger("pointermove", 1, 160, 160, at);
  finger("pointerup", 1, 160, 160, at);
  expect(stage.elementOf("one").style.left).toBe("10%");
  expect(stage.box("one")).toEqual(before);
});

// Bug it catches: the screen forgot to say that a finger left, and from then on every single one zooms.
test("a pinch whose fingers were both lost is over at the next press", () => {
  start();
  const errors = [];
  const onError = (event) => errors.push(event.message);
  window.addEventListener("error", onError);
  finger("pointerdown", 1, 100, 200);
  finger("pointerdown", 2, 200, 200);
  finger("pointerdown", 1, 60, 60);
  finger("pointermove", 1, 90, 90);
  finger("pointerup", 1, 90, 90);
  window.removeEventListener("error", onError);
  expect(errors).toEqual([]);
});

test("a finger that was lost does not count with the next one", () => {
  const { stage } = start();
  const at = stage.elementOf("one").firstChild;
  finger("pointerdown", 7, 300, 300);
  finger("pointerdown", 1, 60, 60, at);
  finger("pointermove", 1, 120, 120, at);
  finger("pointerup", 1, 120, 120, at);
  expect(stage.zoom).toBe("fit");
  expect(stage.box("one").x).toBeGreaterThan(200);
});

test("the slide comes closer to the box somebody types in, and goes back", () => {
  const { stage, notes } = start();
  const fit = stage.scale;
  stage.openText("one", "end");
  expect(stage.scale).toBeCloseTo(362 / 640, 2);
  expect(stage.zoom).toBe("fit");
  stage.openText("two", "end");
  expect(stage.scale).toBe(1);
  stage.leaveText();
  expect(stage.scale).toBe(fit);
  notes.field.focus();
  stage.setLayout("narrow");
  expect(stage.scale).toBe(fit);
});

test("with a keyboard up, the small slides and the notes give their room to the words", async () => {
  const seen = Object.assign(new EventTarget(), { height: 600, scale: 1, offsetTop: 0 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: seen });
  window.scrollTo = () => {};
  const { stage, list, notes, frame } = start();
  const see = (height) => ((seen.height = height), seen.dispatchEvent(new Event("resize")));
  const room = () => [list.host, notes.host, frame.bottomRoot].map((el) => shown(el) && el.style.display !== "none");
  stage.openText("one", "end");
  expect(room()).toEqual([true, true, true]);
  see(300);
  expect(room()).toEqual([false, false, false]);
  notes.field.focus();
  await settle();
  expect(room()).toEqual([false, true, false]);
  see(600);
  expect(room()).toEqual([true, true, true]);
  delete window.visualViewport;
});

test("the notes start folded on a phone, until somebody opens them", () => {
  const wide = window.innerWidth;
  const open = (width) => {
    window.innerWidth = width;
    const { notes } = start();
    const is = notes.open;
    return [is, notes];
  };
  const again = () => { app.dispose(); app = null; };
  localStorage.clear();
  expect(open(1024)[0]).toBe(true);
  again();
  const [first, notes] = open(390);
  expect(first).toBe(false);
  notes.toggle();
  again();
  expect(open(390)[0]).toBe(true);
  localStorage.clear();
  window.innerWidth = wide;
});

// Bug it catches: on a phone there is no way to take several slides, or a tap still adds one after Done.
test("Select more in a slide's menu lets a tap add a slide, until Done or a command that opens another one", async () => {
  const { stage, commands, frame, list } = start();
  const line = () => (frame.notice.el.hidden ? null : frame.notice.el.textContent);
  const rows = () => [...list.host.shadowRoot.querySelectorAll("[role=option]")];
  const chosen = () => rows().filter((one) => one.getAttribute("aria-selected") === "true").length;
  const done = () => frame.notice.el.querySelector("[data-slides-notice-action]").click();
  commands.run("select-slides");
  await settle();
  expect(line()).toContain("1 slide selected");
  rows()[1].click();
  await settle();
  expect([chosen(), line()]).toEqual([2, expect.stringContaining("2 slides selected")]);
  commands.run("skip-slide");
  await settle();
  expect(line()).toContain("2 slides selected");
  done();
  await settle();
  expect([chosen(), line()]).toEqual([2, null]);
  rows()[0].click();
  expect(chosen()).toBe(1);
  commands.run("select-slides");
  commands.run("next-slide");
  await settle();
  expect([chosen(), line(), stage.now]).toEqual([1, null, "s2"]);
  rows()[0].click();
  rows()[1].click();
  expect(chosen()).toBe(1);
});

test("Select more says how many things are chosen, and Done ends it", async () => {
  const { stage, commands, frame } = start();
  const line = () => (frame.notice.el.hidden ? null : frame.notice.el.textContent);
  const tap = (id) => ["pointerdown", "pointerup"].forEach((type) => finger(type, 1, 50, 50, stage.elementOf(id)));
  tap("one");
  commands.run("select-more");
  await settle();
  expect(line()).toContain("1 selected");
  tap("two");
  await settle();
  expect(line()).toContain("2 selected");
  frame.notice.el.querySelector("[data-slides-notice-action]").click();
  await settle();
  expect(line()).toBeNull();
  expect(stage.selection.ids()).toEqual(["one", "two"]);
  tap("two");
  expect([stage.adding, stage.selection.ids()]).toEqual([false, ["two"]]);
});
