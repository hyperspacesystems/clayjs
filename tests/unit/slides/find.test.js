/**
 * @jest-environment jsdom
 */
// Find and replace in Slides (src/slides/find.js) with the kit's line for it (src/appkit/find-bar.js). Sheet's is in
// tests/unit/sheet/find.test.js. jsdom has no layout, so where the color lies is checked in a browser.
import { expect, test } from "@jest/globals";
import { patternOf } from "../../../src/slides/find.js";
import { box, fillBrowser, press, slide, startEditor, type } from "../../helpers/slides-app.js";

const AT = "left:10%;top:10%;width:30%;height:20%";
const NOTES = '<div class="obj" hidden data-nosnippet data-id="s1n" data-pos="~" data-kind="notes"><p data-id="n1" data-pos="a">Say the plan aloud</p></div>';
const COMMENT = '<div class="obj" hidden data-nosnippet data-id="s1c" data-pos="~" data-kind="comment"><p data-id="c1" data-pos="a">Is this plan final?</p></div>';
const TABLE = '<table class="obj" data-id="t" data-pos="b" data-kind="table" style="' + AT + '"><colgroup><col data-id="k1" data-pos="a"><col data-id="k2" data-pos="b"></colgroup><tbody><tr data-id="r1" data-pos="a"><td>Plan A</td><td>Cost</td></tr></tbody></table>';
const DECK = slide("s1", "a", box("one", "a", AT, "The <b>plan</b> and a plan") + NOTES + COMMENT)
  + slide("s2", "b", box("two", "a", AT, "Nothing here"))
  + slide("s3", "c", box("three", "a", AT, "Our plan") + TABLE + box("four", "c", AT, "Locked plan", ' data-lock="yes"'));

let app = null;
let deck = null;
beforeAll(() => {
  fillBrowser();
  Range.prototype.getClientRects = () => [{ left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10 }];
});
afterAll(() => delete Range.prototype.getClientRects);
afterEach(() => {
  app?.dispose();
  app = null;
});
const start = (slides = DECK) => (({ app, deck } = startEditor(slides)), app);
const bar = () => app.frame.strip("find").firstElementChild;
const part = (name) => bar().querySelector("[" + name + "]");
const count = () => part("data-find-count").textContent;
function fill(name, text) {
  part(name).value = text;
  part(name).dispatchEvent(new Event("input", { bubbles: true }));
}
const find = (text, how) => (app.commands.run(how ?? "find"), fill("data-find-input", text));
const enter = (more) => part("data-find-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more }));
const words = (selector) => document.querySelector('main [data-id="' + selector + '"]').textContent;
const found = () => [...document.querySelectorAll("*")].flatMap((el) => [...(el.shadowRoot?.querySelectorAll("[slides-found]") ?? [])]).flatMap((one) => [...one.children]);

test("finds the words on slides, in tables and in the notes, in the order somebody reads them", () => {
  const { stage, notes } = start();
  stage.show("s2");
  find("plan");
  expect([count(), stage.now]).toEqual(["4 of 6", "s3"]);
  enter();
  expect(count()).toBe("5 of 6");
  enter();
  enter();
  expect([count(), stage.now, found().length]).toEqual(["1 of 6", "s1", 2]);
  expect(found().filter((one) => one.hasAttribute("slides-found-now"))).toHaveLength(1);
  enter({ shiftKey: true });
  expect([count(), stage.now]).toEqual(["6 of 6", "s3"]);
  enter();
  enter();
  if (notes.open) notes.toggle();
  enter();
  expect([count(), stage.now, notes.open]).toEqual(["3 of 6", "s1", true]);
  // The colors go with the notes they are in.
  expect(notes.over.children).toHaveLength(1);
  stage.show("s2");
  expect(notes.over.children).toHaveLength(0);
  stage.show("s1");
  expect(notes.over.children).toHaveLength(1);
  part("data-find-case").click();
  fill("data-find-input", "Plan");
  expect([count(), stage.now]).toEqual(["1 of 1", "s3"]);
});

// Bug it catches: with a video chosen on the third slide the search begins at the first one, or a word is found in the
// title of a video, which nobody sees and nothing can replace.
test("begins at the slide with the chosen video, and passes by its title", () => {
  const film = '<figure class="obj" data-id="f" data-pos="b" data-kind="video" style="' + AT + '"><a href="https://www.youtube.com/watch?v=aqz-KE-bpKQ">The plan</a></figure>';
  const { stage } = start(slide("s1", "a", box("one", "a", AT, "A plan")) + slide("s2", "b", film + box("two", "c", AT, "Our plan")));
  stage.show("s2");
  stage.selection.set(["f"]);
  find("plan");
  expect([count(), stage.now]).toEqual(["2 of 2", "s2"]);
});

// Bug it catches: words with a curly quote or a hard space, which most good texts have, are not found by what a keyboard types.
test("a straight quote and a space find the curly and the hard one, and signs are only signs", () => {
  expect("Don’t say\u00a0“no”".match(patternOf("don't say \"no\""))).toHaveLength(1);
  expect("It's".match(patternOf("it’s"))).toHaveLength(1);
  expect("a+b (c) \\ [d] a.b".match(patternOf("a+b (c) \\ [d]"))).toHaveLength(1);
  expect("axb".match(patternOf("a.b"))).toBeNull();
});

test("Replace changes one in its own look and goes on behind it, and each is an undo step", () => {
  const { stage, commands } = start();
  find("plan", "find-replace");
  fill("data-replace-input", "our plan");
  part("data-find-replace").click();
  expect(document.querySelector('[data-id="onep"]').innerHTML).toBe("The <b>our plan</b> and a plan");
  expect(count()).toBe("2 of 6");
  part("data-find-replace").click();
  expect(words("onep")).toBe("The our plan and a our plan");
  expect([count(), stage.now]).toEqual(["3 of 6", "s1"]);
  commands.run("undo");
  expect(words("onep")).toBe("The our plan and a plan");
});

// Bug it catches: a second match in one line is replaced where it stood before the first one changed, or a locked thing changes.
test("Replace all changes every one in one undo step, and says what it left alone", () => {
  const { commands, frame } = start();
  find("plan", "find-replace");
  expect(part("data-find-replace-all").textContent).toBe("Replace all (5)");
  fill("data-replace-input", "road map");
  part("data-find-replace-all").click();
  expect(["onep", "n1", "threep", "fourp", "c1"].map(words)).toEqual(["The road map and a road map", "Say the road map aloud", "Our road map", "Locked plan", "Is this plan final?"]);
  expect(document.querySelector("main td").textContent).toBe("road map A");
  expect(document.querySelector('[data-id="onep"] b').textContent).toBe("road map");
  expect(frame.notice.el.textContent).toMatch(/Replaced 5 matches\. 1 match wasn't replaced\. It's in a locked item/);
  expect(count()).toBe("1 of 1");
  commands.run("undo");
  expect(["onep", "n1", "threep"].map(words)).toEqual(["The plan and a plan", "Say the plan aloud", "Our plan"]);
  expect(deck.canUndo()).toBe(false);
  // What stands right behind a match is another word already when its turn comes.
  app.dispose();
  start(slide("s1", "a", box("one", "a", AT, "-a-a and -a")));
  find("-a", "find-replace");
  fill("data-replace-input", "b");
  part("data-find-replace-all").click();
  expect(words("onep")).toBe("bb and b");
});

test("Escape chooses the words that were found, and typing takes their place", () => {
  const { stage } = start();
  find("plan");
  enter();
  press("Escape", {}, part("data-find-input"));
  expect([bar().hidden, String(getSelection()), found().length]).toEqual([true, "plan", 0]);
  type("map");
  expect(words("onep")).toBe("The plan and a map");
  find("cost");
  press("Escape", {}, part("data-find-input"));
  expect([stage.now, String(getSelection())]).toEqual(["s3", "Cost"]);
  find("aloud");
  press("Escape", {}, part("data-find-input"));
  expect(document.activeElement).toBe(app.notes.field);
  expect(String(getSelection())).toBe("aloud");
  // Nobody can type in a locked one, and no color stays behind.
  find("locked");
  expect(found()).toHaveLength(1);
  press("Escape", {}, part("data-find-input"));
  expect([found().length, document.activeElement]).toEqual([0, document.querySelector("main")]);
});

// Bug it catches: a coworker deletes the slide with the match, or writes the words somewhere else, and the line counts what is no longer there.
test("the count follows what somebody else changes, and the match that is shown stays", () => {
  const { stage } = start();
  find("plan");
  enter();
  expect(count()).toBe("2 of 6");
  deck.edit({ t: "add", slide: "s1", obj: "one", para: "new", value: { props: { tag: "p", pos: "0" }, text: "Plan first", marks: [] } });
  expect([count(), stage.now]).toEqual(["3 of 7", "s1"]);
  deck.edit({ t: "del", slide: "s1" });
  expect(count()).toMatch(/ of 3$/);
  expect(found().length).toBe(0);
});

test("the keys open it from words in use and from inside it", () => {
  const { stage } = start();
  const at = (place) => ({ anchor: { slide: "s1", obj: "one", para: "onep", at: place } });
  stage.openText("one", at(10));
  expect(press("f", { ctrlKey: true }).defaultPrevented).toBe(true);
  expect([bar().hidden, part("data-find-replace-row").hidden]).toEqual([false, true]);
  expect(press("h", { ctrlKey: true }, part("data-find-input")).defaultPrevented).toBe(true);
  expect(part("data-find-replace-row").hidden).toBe(false);
  press("Escape", {}, part("data-find-input"));
  expect(app.typing.place?.obj).toBe("one");
  find("plan");
  expect(count()).toBe("2 of 6");
});
