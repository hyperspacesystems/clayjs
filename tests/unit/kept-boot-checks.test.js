/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";

/**
 * The marking mistakes a kept file's author has to hear about once per edit boot: a save
 * that can never be composed because of them is refused, so each one is named at boot.
 * The checks are about the top-level marked parts, which is what a save composes.
 */

const errors = jest.spyOn(console, "error").mockImplementation(() => {});
jest.spyOn(console, "warn").mockImplementation(() => {});

let bootChecks;
let sourceCheck;
let startKeptNotice;

const doc = (html) => new DOMParser().parseFromString(html, "text/html");

beforeAll(async () => {
  window.clayEditMode = true;
  ({ bootChecks, sourceCheck, startKeptNotice } = await import("../../src/core/kept-notice.js"));
});

test("two top-level marked parts with one id are reported", () => {
  const { dupes } = bootChecks(doc("<body><section save id=\"a\">x</section><section save id=\"b\"></section><section save id=\"a\"></section></body>"));
  expect(dupes).toEqual(["a"]);
});

test("a marked part nested inside another one is not a second part with its id", () => {
  const { dupes } = bootChecks(doc("<body><div><section save id=\"a\"><p save id=\"a\">x</p></section></div></body>"));
  expect(dupes).toEqual([]);
});

test("html, head and body marked save are reported as roots", () => {
  const { markedRoots } = bootChecks(doc("<html><head><title>t</title></head><body save><p>x</p></body></html>"));
  expect(markedRoots).toHaveLength(1);
  expect(markedRoots[0].localName).toBe("body");
});

test("id-less marked parts that are otherwise identical are reported", () => {
  const { twins } = bootChecks(doc("<body><div><p editable>one</p><p editable>two</p></div></body>"));
  expect(twins).toHaveLength(2);
});

test("editable areas outside every kept part are listed", () => {
  const { loose } = bootChecks(doc("<body><div contenteditable>x</div><section save><p editable>y</p></section></body>"));
  expect(loose).toHaveLength(1);
  expect(loose[0].textContent).toBe("x");
});

test("an editable cms-template seed outside every kept part is not reported, and one without the seed is", () => {
  const seed = bootChecks(doc('<body><ul save><li>one</li></ul><div class="seeds"><p cms-template contenteditable="plaintext-only"></p></div></body>'));
  expect(seed.loose).toEqual([]);

  const stray = bootChecks(doc('<body><ul save><li>one</li></ul><div class="seeds"><p contenteditable="plaintext-only"></p></div></body>'));
  expect(stray.loose).toHaveLength(1);
});

const missingSource = () =>
  errors.mock.calls.filter(([message]) => typeof message === "string" && message.includes("needs the source plugin")).length;

test("the source plugin is reported missing only when the boot plan did not name it", () => {
  // `clay.plugins` is the plan, set before ready and before the late plugins load, so the
  // check has to read it rather than a plugin's namespace.
  window.clay = { plugins: ["source"] };
  sourceCheck();
  expect(missingSource()).toBe(0);

  window.clay = { plugins: [] };
  sourceCheck();
  expect(missingSource()).toBe(1);

  delete window.clay;
});

const ownedErrors = () =>
  errors.mock.calls.filter(([message]) => typeof message === "string" && message.includes("cannot be used in a file with save")).length;

test("an owned region registered after boot is reported once", async () => {
  const { own } = await import("../../src/lib/owned-regions.js");
  errors.mockClear();
  document.documentElement.setAttribute("save", "marked");
  try {
    startKeptNotice();
    own("[data-owned-one]", { serialize: () => "", revision: () => 0 });
    expect(ownedErrors()).toBe(1);
    own("[data-owned-two]", { serialize: () => "", revision: () => 0 });
    expect(ownedErrors()).toBe(1);
  } finally {
    document.documentElement.removeAttribute("save");
  }
});
