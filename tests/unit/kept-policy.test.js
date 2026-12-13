/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

/**
 * Which parts of a kept file a save may change.
 *
 * A file opts in with <html save="marked">, and from then on a save writes the bytes
 * the file already holds with only the kept parts replaced. So this module answers
 * three questions the rest of the mechanism cannot answer for itself:
 *
 *   which elements are kept parts, TOP-MOST only. A nested part returned as well as
 *   its container is swapped in twice, and its content doubles in the file.
 *
 *   which parts of the tree an edit belongs to, so chrome the page draws for itself
 *   is not counted as unsaved work and never reaches the file.
 *
 *   what is left of a save clone when the comparison domains are read, so a badge
 *   the page redraws is not an edit.
 */

import { KEPT_SELECTOR, KEPT_CONTROLS, keptMode, insideKept, pruneToKept, KeptSaveError } from "../../src/lib/region-policy.js";
import { topKept, markedRoots } from "../../src/source/kept-compose.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

describe("keptMode", () => {
  test("true for save=marked and clay-save=marked, false otherwise", () => {
    expect(keptMode(parse('<html save="marked"><body></body></html>'))).toBe(true);
    expect(keptMode(parse('<html clay-save="marked"><body></body></html>'))).toBe(true);
    expect(keptMode(parse('<html save="whole"><body></body></html>'))).toBe(false);
    expect(keptMode(parse("<html><body></body></html>"))).toBe(false);
  });
});

describe("KEPT_SELECTOR", () => {
  test("never matches the html element that opts the file in", () => {
    const doc = parse('<html save="marked"><body><p editable>x</p></body></html>');
    expect(doc.documentElement.matches(KEPT_SELECTOR)).toBe(false);
    expect(doc.querySelectorAll(KEPT_SELECTOR).length).toBe(1);
  });
});

describe("KEPT_CONTROLS", () => {
  test("the form controls a kept file saves without [persist], and only those", () => {
    const doc = parse([
      '<html save="marked"><body>',
      '<section save><input type="text" id="in"><textarea id="ta"></textarea><input type="password" id="pw"></section>',
      '<input save id="self">',
      '<input type="text" id="out">',
      "</body></html>",
    ].join(""));
    const at = (id) => doc.getElementById(id);
    expect(at("in").matches(KEPT_CONTROLS)).toBe(true);
    expect(at("ta").matches(KEPT_CONTROLS)).toBe(true);
    expect(at("self").matches(KEPT_CONTROLS)).toBe(true);
    expect(at("pw").matches(KEPT_CONTROLS)).toBe(false);
    expect(at("out").matches(KEPT_CONTROLS)).toBe(false);
  });
});

describe("topKept", () => {
  test("returns the outermost kept parts and nothing nested inside them", () => {
    const doc = parse('<html><body><ul id="a" save><li editable>x</li></ul><p persist></p></body></html>');
    const found = topKept(doc.documentElement);
    expect(found.map((el) => el.localName + (el.id ? "#" + el.id : ""))).toEqual(["ul#a", "p"]);
  });
});

describe("markedRoots", () => {
  test("a plain opt-in marks no root", () => {
    expect(markedRoots(parse('<html save="marked"><body></body></html>').documentElement)).toEqual([]);
  });

  test("a marked body is a marked root", () => {
    const doc = parse('<html save="marked"><body save><p editable>x</p></body></html>');
    expect(markedRoots(doc.documentElement).map((el) => el.localName)).toEqual(["body"]);
  });

  test("a marked html is a marked root", () => {
    const doc = parse('<html save="marked" editable><body></body></html>');
    expect(markedRoots(doc.documentElement).map((el) => el.localName)).toEqual(["html"]);
  });
});

describe("insideKept", () => {
  const doc = parse('<html save="marked"><head><title>T</title></head><body><ul save><li id="k">kept</li></ul><span id="out">toolbar</span></body></html>');

  test("a text node inside a kept part is inside it", () => {
    expect(insideKept(doc.querySelector("#k").firstChild)).toBe(true);
  });

  test("a toolbar outside the kept parts is not", () => {
    expect(insideKept(doc.querySelector("#out"))).toBe(false);
  });

  test("a managed head entry is inside, and body is not", () => {
    expect(insideKept(doc.querySelector("title"))).toBe(true);
    expect(insideKept(doc.body)).toBe(false);
  });
});

describe("pruneToKept", () => {
  const SRC = [
    "<!DOCTYPE html>",
    '<html lang="en" class="dark" data-x="1">',
    "<head><title>T</title></head>",
    "<body>",
    '<div class="wrap"><ul id="items" save class="list"><li data-id="a">Apples</li></ul></div>',
    '<span class="toolbar">x</span>',
    "</body>",
    "</html>",
  ].join("");

  test("keeps the kept part whole and leaves nothing of the chrome around it", () => {
    const clone = parse(SRC).documentElement;
    pruneToKept(clone);

    const ul = clone.querySelector("#items");
    expect(ul).not.toBeNull();
    expect(ul.getAttribute("class")).toBe("list");
    expect(ul.querySelector('[data-id="a"]').textContent).toBe("Apples");
    expect(clone.getAttribute("lang")).toBe("en");
    expect(clone.hasAttribute("class")).toBe(false);
    expect(clone.hasAttribute("data-x")).toBe(false);
    expect(clone.querySelector(".toolbar")).toBeNull();
    expect(clone.querySelector("#items").parentElement.hasAttribute("class")).toBe(false);
    expect(clone.querySelector("title").textContent).toBe("T");
  });
});

describe("KeptSaveError", () => {
  test("carries the code a save pipeline refuses on", () => {
    const err = new KeptSaveError("kept-no-source", "no stored copy", { id: "x" });
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("kept-no-source");
    expect(err.detail).toEqual({ id: "x" });
  });
});
