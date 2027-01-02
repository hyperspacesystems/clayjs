/**
 * @jest-environment jsdom
 */
// Words that get smaller when they do not fit their box (src/slides/fit.js). jsdom has no layout, so a box here is as
// high as its letters need: 100 of them fill a slide's height at full size, and half as large they need a quarter.
import { expect, jest, test } from "@jest/globals";
import { box, fillBrowser, settle, slide, startEditor, type } from "../../helpers/slides-app.js";
import { fitOf } from "../../../src/slides/fit.js";

const AT = "left:10%;top:10%;width:30%;min-height:20%";
const FITS = ' data-fit="shrink"';
const fill = (count) => "x".repeat(count);
let app = null;
let deck = null;
beforeAll(() => {
  fillBrowser();
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      const least = (parseFloat(this.style.minHeight || this.style.height) || 0) * 7.2;
      const fit = Number(this.style.getPropertyValue("--fit") || 1);
      return this.closest("[slides-now]") ? Math.round(Math.max(least, this.textContent.length * 7.2 * fit * fit)) : 0;
    },
  });
});
afterEach(() => {
  app?.dispose();
  app = null;
});
const start = (slides) => (({ app, deck } = startEditor(slides)), app);
const node = (id, page = app.stage.now) => deck.view().slides[page].objs[id].props;
const styleOf = (id) => document.querySelector('[data-id="' + id + '"]').getAttribute("style");

// Bug it catches: a long title runs over what is under it, or an undo leaves small letters behind.
test("words that do not fit get smaller as somebody types, and larger again, also with an undo", () => {
  const { stage, commands } = start(slide("s1", "a", box("one", "a", AT, fill(18), FITS)));
  stage.openText("one", "end");
  type("xx");
  expect(node("one")["css:--fit"]).toBeUndefined();
  type("xxxx");
  expect(node("one")["css:--fit"]).toBe("0.9");
  expect(styleOf("one")).toBe(AT + ";--fit:0.9");
  type(fill(20));
  expect(node("one")["css:--fit"]).toBe("0.65");
  // So small that nobody can read it is no help: the box grows then.
  type(fill(200));
  expect(node("one")["css:--fit"]).toBe("0.5");
  commands.run("undo");
  expect([node("one")["css:--fit"], styleOf("one"), deck.canUndo()]).toEqual([undefined, AT, false]);
  commands.run("redo");
  expect(node("one")["css:--fit"]).toBe("0.5");
});

test("a smaller box makes its words smaller, and one without the switch grows", () => {
  const { stage } = start(slide("s1", "a", box("one", "a", AT, fill(18), FITS) + box("two", "b", AT, fill(18))));
  for (const id of ["one", "two"]) stage.commit([{ id, box: { h: 72 } }]);
  expect([node("one")["css:--fit"], node("two")["css:--fit"]]).toEqual(["0.75", undefined]);
  expect(stage.box("two").h).toBe(130);
});

// Bug it catches: two computers with different fonts change the size back and forth for as long as both are open.
test("what a coworker changes is theirs to work out", () => {
  const { changed } = start(slide("s1", "a", box("one", "a", AT, "x", FITS) + box("two", "b", AT, "x", FITS)));
  const words = { t: "add", slide: "s1", obj: "one", para: "new", value: { props: { tag: "p", pos: "b" }, text: fill(40), marks: [] } };
  const spy = jest.spyOn(app, "changed").mockImplementation((how) => changed({ ...how, mine: false }));
  deck.edit(words);
  spy.mockRestore();
  deck.edit({ t: "set", slide: "s1", obj: "two", props: { w: 40 } });
  expect(node("one")["css:--fit"]).toBeUndefined();
});

// Bug it catches: a longer name put in everywhere runs over on all the slides that were not open.
test("a box on another slide gets its size when that slide is opened", () => {
  const { stage } = start(slide("s1", "a", box("one", "a", AT)) + slide("s2", "b", box("two", "a", AT, "x", FITS)));
  deck.edit({ t: "add", slide: "s2", obj: "two", para: "new", value: { props: { tag: "p", pos: "b" }, text: fill(40), marks: [] } });
  expect(node("two", "s2")["css:--fit"]).toBeUndefined();
  stage.show("s2");
  expect(node("two")["css:--fit"]).toBe("0.7");
});

// Bug it catches: the words of a copy are made small the moment it is there, and then Undo takes the copy for something
// that somebody else changed, and leaves it.
test.each([["duplicate-slide", [2, 1]], ["duplicate", [1, 2]]])("an undo of %s takes the copy away, also when its words were made smaller", (command, both) => {
  const { stage, commands } = start(slide("s1", "a", box("one", "a", AT, fill(30), FITS)));
  const things = () => [Object.keys(deck.view().slides).length, Object.keys(stage.slide().objs).length];
  stage.selection.set(["one"]);
  commands.run(command);
  expect([things(), Object.values(stage.slide().objs).at(-1).props["css:--fit"]]).toEqual([both, "0.8"]);
  commands.run("undo");
  expect([things(), deck.canUndo()]).toEqual([[1, 1], false]);
});

test("a size that is left from before counts only for a box that makes its words smaller", () => {
  const props = { "css:--fit": "0.7" };
  expect([fitOf({ props }), fitOf({ props: { ...props, "@data-fit": "shrink" } })]).toEqual([1, 0.7]);
});

test("the boxes of a new slide have it, and the Format panel turns it on and off", async () => {
  const { stage, commands, dock } = start(slide("s1", "a", box("one", "a", AT, fill(40))));
  stage.selection.set(["one"]);
  commands.run("format");
  const button = () => dock.host.shadowRoot.querySelector("[data-shrink]");
  button().click();
  await settle();
  expect([node("one")["@data-fit"], node("one")["css:--fit"], button().getAttribute("aria-pressed")]).toEqual(["shrink", "0.7", "true"]);
  expect(button().textContent).toContain("70%");
  button().click();
  await settle();
  expect([node("one")["@data-fit"], node("one")["css:--fit"], button().getAttribute("aria-pressed")]).toEqual([undefined, undefined, "false"]);
  commands.run("new-slide");
  expect(Object.values(deck.view().slides[stage.now].objs).map(({ props }) => props["@data-fit"])).toEqual(["shrink", "shrink"]);
  commands.run("text-box");
  expect(stage.chosen()[0][1].props["@data-fit"]).toBeUndefined();
});

// Bug it catches: somebody selects the whole title, makes it larger, and now it never gets smaller again.
test("a size for all the words is the box's, and the toolbar shows the size that was chosen", () => {
  const { stage, look } = start(slide("s1", "a", box("one", "a", AT, '<span style="font-size:5cqw">Big</span> words', FITS)));
  stage.openText("one", "all");
  look.setWords("size", 64);
  expect(document.querySelector('[data-id="onep"]').innerHTML).toBe("Big words");
  expect(node("one")["css:font-size"]).toBe("5cqw");
  expect(String(getSelection())).toBe("Big words");
  stage.openText("one", { anchor: { slide: "s1", obj: "one", para: "onep", at: 0 }, focus: { slide: "s1", obj: "one", para: "onep", at: 3 } });
  look.setWords("size", 32);
  expect(document.querySelector('[data-id="onep"]').innerHTML).toBe('<span style="font-size:2.5cqw">Big</span> words');
  // The theme's size, drawn smaller.
  deck.edit({ t: "set", slide: "s1", obj: "one", props: { "css:font-size": null } });
  stage.openText("one", "end");
  type(fill(32));
  expect(node("one")["css:--fit"]).toBe("0.7");
  document.querySelector('[data-id="onep"]').style.fontSize = "22.4px";
  expect(look.read().size).toBe(32);
});
