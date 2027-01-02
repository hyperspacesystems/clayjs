/**
 * @jest-environment jsdom
 */
// The panel for what moves during a show (src/slides/animate.js): what it writes in the deck. A person who sets
// an order here counts on it in front of a room, so the order in the panel is the order of the clicks.
import { createSlidesApp } from "../../../src/slides/app.js";
import { clicksOf } from "../../../src/slides/clicks.js";
import { createDeck } from "../../../src/slides/deck.js";
import { PARTS } from "../../helpers/slides-app.js";

const box = (id, pos, words, more = "") => '<div class="obj" data-id="' + id + '" data-pos="' + pos + '" data-kind="box"' + more + ' style="left:10%;top:10%;width:30%;height:20%">' + words.map((text, at) => '<p data-id="' + id + at + '" data-pos="' + "abc"[at] + '">' + text + "</p>").join("") + "</div>";
const DECK = '<section class="slide" data-id="s1" data-pos="a">' + box("one", "a", ["First"]) + box("two", "b", ["Second"]) + box("list", "c", ["Milk", "Eggs", "Tea"]) + "</section>";

let app = null;
let deck = null;
afterEach(() => app?.dispose());
function start(slides = DECK) {
  document.body.innerHTML = '<div id="work"><div deck><main class="deck">' + slides + "</main></div></div>";
  deck = createDeck(document.querySelector("[deck]"), { changed: (how) => app?.changed(how) });
  app = createSlidesApp({ deck, ready: PARTS });
  app.commands.run("animate");
}
const panel = () => document.querySelector('[data-clay-ui="slides-dock"]').shadowRoot;
const settle = () => new Promise((resolve) => setTimeout(resolve));
async function choose(...ids) {
  app.stage.selection.set(ids);
  await settle();
}
async function press(name) {
  panel().querySelector('[data-animate="' + name + '"]').click();
  await settle();
}
async function row(action, at) {
  const buttons = [...panel().querySelectorAll('[data-step-key^="' + action + ' "]')];
  buttons[at].focus();
  buttons[at].click();
  await settle();
}
const rows = () => [...panel().querySelectorAll('[data-step-key^="name "]')].map((button) => button.textContent);
// What each click shows, as the show reads it.
const clicks = () => clicksOf(document.querySelector('[deck] [data-id="s1"]')).map((elements) => elements.map((el) => el.getAttribute("data-id")));

test("what somebody makes wait for a click comes in the order they did that, and things chosen together come together", async () => {
  start();
  await choose("two");
  await press("on-click");
  await choose("one", "list");
  await press("on-click");
  expect(clicks()).toEqual([["two"], ["one", "list"]]);
  expect(rows()).toEqual(["Second", "First, Milk Eggs Tea"]);
  await press("on-click");
  expect(clicks()).toEqual([["two"]]);
  app.commands.run("undo");
  expect(clicks()).toEqual([["two"], ["one", "list"]]);
});

test("a list comes line by line, also with a line that is added later", async () => {
  start();
  // Bug it catches: nobody knows that lines can come one at a time before they have found the other button.
  const byLine = () => panel().querySelector('[data-animate="by-line"]');
  await choose("one");
  await press("on-click");
  expect([byLine().hidden, byLine().getAttribute("aria-disabled")]).toEqual([false, "true"]);
  await press("on-click");
  await choose("list");
  expect(byLine().getAttribute("aria-disabled")).toBe("true");
  await press("on-click");
  expect(byLine().getAttribute("aria-disabled")).not.toBe("true");
  await press("by-line");
  expect(clicks()).toEqual([["list"], ["list1"], ["list2"]]);
  deck.edit({ t: "add", slide: "s1", obj: "list", para: "new", value: { props: { tag: "p", pos: "d" }, text: "Jam", marks: [] } });
  await settle();
  expect(clicks()).toEqual([["list"], ["list1"], ["list2"], ["new"]]);
});

// Bug it catches: the panel moves one row, and the show still has the old order, or the keys fall off the button.
test("a row moves earlier and later in one step to undo, and the keys stay on its button", async () => {
  start();
  for (const id of ["one", "two", "list"]) {
    await choose(id);
    await press("on-click");
  }
  await row("earlier", 2);
  expect(clicks()).toEqual([["one"], ["list"], ["two"]]);
  expect(panel().activeElement.getAttribute("data-step-key")).toBe("earlier list/");
  await row("later", 0);
  expect(clicks()).toEqual([["list"], ["one"], ["two"]]);
  app.commands.run("undo");
  await settle();
  expect(clicks()).toEqual([["one"], ["list"], ["two"]]);
  await row("remove", 1);
  expect(clicks()).toEqual([["one"], ["two"]]);
});

// Bug it catches: an AI gave every line a number, somebody makes the box wait, and the first clicks show nothing.
test("a line that says it comes before its box comes with it", async () => {
  start(DECK.replace('data-id="list0"', 'data-id="list0" data-step="1"').replace('data-id="list1"', 'data-id="list1" data-step="2"'));
  expect(clicks()).toEqual([["list0"], ["list1"]]);
  await choose("list");
  await press("on-click");
  expect(clicks()).toEqual([["list"]]);
  expect(rows()).toEqual(["Milk Eggs Tea"]);
});

// Bug it catches: a coworker gives the steps other numbers, and the buttons of an open panel write the old ones.
test("a row moves from where it is now, after somebody else changed the numbers", async () => {
  start();
  for (const id of ["one", "two", "list"]) {
    await choose(id);
    await press("on-click");
  }
  deck.edit(["one", "two", "list"].map((obj, at) => ({ t: "set", slide: "s1", obj, props: { "@data-step": String(at + 4) } })));
  await settle();
  await row("later", 1);
  expect(clicks()).toEqual([["one"], ["list"], ["two"]]);
});

test("the slide says how it comes in, and a cut says nothing", async () => {
  start();
  const now = () => deck.view().slides.s1.props["@data-transition"];
  await press("in-morph");
  expect(now()).toBe("morph");
  await press("in-none");
  expect(now()).toBe(undefined);
});

test("a locked thing keeps its place in the order", async () => {
  start(DECK.replace('data-id="one"', 'data-id="one" data-lock="yes"'));
  await choose("one", "two");
  await press("on-click");
  expect(clicks()).toEqual([["two"]]);
});
