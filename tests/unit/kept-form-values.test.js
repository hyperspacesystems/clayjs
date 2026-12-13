/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/groceries.html"}
 */

/**
 * Form values inside a kept part are saved without [persist].
 *
 * A page whose controls rely on persist says so per control. A kept file has already
 * said the same thing at the part: the author marked this list, this form, this card as
 * the thing the file holds, so a value typed into it is part of what the file holds.
 * Requiring [persist] too would silently drop exactly the content the opt-in is for.
 *
 * Outside the kept parts nothing changes: a control there is saved only when the author
 * asked, and a password field is never saved at all.
 */

import { jest } from "@jest/globals";

let snapshot;

beforeAll(async () => {
  jest.resetModules();
  window.clayEditMode = true;
  document.documentElement.setAttribute("save", "marked");
  document.body.innerHTML = [
    '<form id=f save>',
    '<input id=name>',
    '<input id=pw type=password>',
    "<textarea id=note></textarea>",
    "</form>",
    "<input id=search>",
  ].join("");
  await import("../../src/core/persist.js");
  snapshot = await import("../../src/core/snapshot.js");
});

const type = (el, value) => {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

test("a control inside a kept part saves its value, and one outside it does not", () => {
  type(document.querySelector("#name"), "Ada");
  type(document.querySelector("#pw"), "secret");
  type(document.querySelector("#note"), "hi");
  type(document.querySelector("#search"), "milk");

  const clone = snapshot.captureSaveClone({ flushUndo: false, authored: false });

  expect(clone.querySelector("#name").getAttribute("value")).toBe("Ada");
  expect(clone.querySelector("#note").textContent).toBe("hi");
  expect(clone.querySelector("#pw").hasAttribute("value")).toBe(false);
  expect(clone.querySelector("#search").hasAttribute("value")).toBe(false);
});

test("without the opt-in, a control is saved only when the author asked", () => {
  document.documentElement.removeAttribute("save");
  try {
    type(document.querySelector("#name"), "Bob");
    const clone = snapshot.captureSaveClone({ flushUndo: false, authored: false });
    expect(clone.querySelector("#name").getAttribute("value")).not.toBe("Bob");
  } finally {
    document.documentElement.setAttribute("save", "marked");
  }
});
