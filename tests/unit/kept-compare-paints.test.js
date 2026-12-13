/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

/**
 * Painted rows in a kept file's comparison.
 *
 * A sapjs app draws the rows of a list from its records, and nothing of that is an edit.
 * In a kept file the app's root is a wrapper around the kept part, so the comparison has
 * to drop the painted rows while that root still says it is one.
 */

let snapshot;

const SRC = [
  "<!DOCTYPE html>",
  '<html save="marked">',
  "<head><title>Board</title></head>",
  "<body>",
  "<div sap>",
  '<ul id="l" save each="cards">',
  '<template><li sap-drawn data-key="~{key}">~{title}</li></template>',
  '<li sap-drawn="x" data-key="a">A</li>',
  "</ul>",
  "</div>",
  "</body>",
  "</html>",
].join("\n");

const clone = () => document.documentElement.cloneNode(true);

beforeAll(async () => {
  window.clayEditMode = true;
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  snapshot = await import("../../src/core/snapshot.js");
});

test("a painted row is not part of what a kept file compares", () => {
  const withRow = clone();
  const withoutRow = clone();
  withoutRow.querySelector('[data-key="a"]').remove();

  const painted = snapshot.serializeForCompare(withRow);
  const plain = snapshot.serializeForCompare(withoutRow);

  expect(painted).not.toContain('data-key="a"');
  expect(painted).not.toContain(">A</li>");
  expect(painted).toBe(plain);
});

test("the kept part itself still compares, painted rows and all", () => {
  const withRow = clone();
  withRow.querySelector("#l").insertAdjacentHTML("beforeend", "<li data-id='z'>Z</li>");
  const edited = snapshot.serializeForCompare(withRow);
  const plain = snapshot.serializeForCompare(clone());
  expect(edited).not.toBe(plain);
  expect(edited).toContain("Z");
});
