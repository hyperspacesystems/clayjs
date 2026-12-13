/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals";

/**
 * A file that saves only its marked parts keeps everything else in this tab. The owner
 * has to hear that from their own actions — typing in editable text outside the marked
 * parts, a drag that lands in an unmarked list, pressing save with nothing marked
 * changed — and never from a script redrawing an unmarked part.
 */

const toasts = [];
const dismissed = [];
jest.unstable_mockModule("../../src/ui/toast-lazy.js", () => ({
  default: jest.fn(),
  toastPersistent: (text, type) => { toasts.push({ text, type }); },
  dismissPersistent: (text) => { dismissed.push(text); },
  preload: jest.fn(),
}));

const warnings = jest.spyOn(console, "warn").mockImplementation(() => {});
jest.spyOn(console, "error").mockImplementation(() => {});

let notice;
let clock = 0;
let listeners;
let observe;

// Detached elements on purpose: the module's own MutationObserver watches the document.
const host = (marker) => {
  const el = document.createElement(marker ? "section" : "div");
  if (marker) el.setAttribute(marker, "");
  return el;
};

const editable = (...markers) => {
  const outer = host(markers[0]);
  const el = document.createElement("p");
  el.setAttribute("contenteditable", "");
  Object.defineProperty(el, "isContentEditable", { value: true });
  outer.append(el);
  return el;
};

const added = (text) => warnings.mock.calls.filter(([message]) => typeof message === "string" && message.includes(text)).length;

beforeAll(async () => {
  window.clayEditMode = true;
  window.clay = { isEditMode: true };
  document.documentElement.setAttribute("save", "marked");
  document.body.innerHTML = '<div id="page"><section save id="part"><p save id="row">x</p><div save-remove><span id="quiet">1</span></div></section></div>';
  jest.spyOn(performance, "now").mockImplementation(() => clock);
  listeners = jest.spyOn(document, "addEventListener");
  observe = jest.spyOn(MutationObserver.prototype, "observe");
  notice = await import("../../src/core/kept-notice.js");
});

test("an explicit save with nothing to save repeats the warning only after a person touched something outside", () => {
  expect(notice.OUTSIDE_TEXT).toBe("Edits here won't be saved.");

  notice.onSaveSkipped({ detail: { explicit: true } });
  expect(toasts).toEqual([]);

  const outside = editable();
  notice.onBeforeInput({ isTrusted: false, target: outside });
  notice.onSaveSkipped({ detail: { explicit: true } });
  expect(toasts).toEqual([]);

  const before = toasts.length;
  notice.onBeforeInput({ isTrusted: true, target: outside });
  const warned = toasts.length;
  expect(warned).toBe(before + 1);
  notice.onSaveSkipped({ detail: {} });
  notice.onSaveSkipped({ detail: { explicit: false } });
  expect(toasts.length).toBe(warned);

  notice.onSaveSkipped({ detail: { explicit: true } });
  expect(toasts.slice(warned)).toEqual([{ text: "Edits here won't be saved.", type: "warning" }]);
  expect(dismissed).toContain("Edits here won't be saved.");

  notice.onBeforeInput({ isTrusted: true, target: outside });
  notice.onSaved();
  notice.onSaveSkipped({ detail: { explicit: true } });
  expect(toasts.length).toBe(warned + 1);
});

test("typing in editable text outside every kept part warns once and only for a person", () => {
  const outside = editable();
  const before = toasts.length;

  notice.onBeforeInput({ isTrusted: false, target: editable() });
  expect(toasts.length).toBe(before);

  notice.onBeforeInput({ isTrusted: true, target: outside });
  expect(toasts.slice(before)).toEqual([{ text: "Edits here won't be saved.", type: "warning" }]);

  notice.onBeforeInput({ isTrusted: true, target: outside });
  expect(toasts.length).toBe(before + 1);

  notice.onBeforeInput({ isTrusted: true, target: editable("save") });
  expect(toasts.length).toBe(before + 1);
});

test("a script change inside a quiet region of a kept part is not the author's", async () => {
  warnings.mockClear();
  document.querySelector("#quiet").textContent = "2";
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(added("script changed a part marked save")).toBe(0);
});

test("an attribute change on a kept part logs nothing; a text change before any gesture does", async () => {
  warnings.mockClear();
  document.querySelector("#part").setAttribute("data-x", "1");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(added("script changed a part marked save")).toBe(0);

  document.querySelector("#row").textContent = "y";
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(added("script changed a part marked save")).toBe(1);
});

test("with the page not in edit mode, typing outside every kept part does not warn", () => {
  const before = toasts.length;
  window.clay.isEditMode = false;
  try {
    notice.onBeforeInput({ isTrusted: true, target: editable() });
    expect(toasts.length).toBe(before);
  } finally {
    window.clay.isEditMode = true;
  }
});

test("a drag into an unmarked list warns only right after a person's own gesture", () => {
  const list = document.createElement("ul");
  const before = toasts.length;

  notice.onSorted({ detail: { to: list } });
  expect(toasts.length).toBe(before);

  clock = 1000;
  notice.noteGesture({ isTrusted: true });
  notice.onSorted({ detail: { to: list } });
  expect(toasts.slice(before).map(({ text }) => text)).toEqual(["Edits here won't be saved."]);

  clock = 5000;
  notice.onSorted({ detail: { to: document.createElement("ul") } });
  expect(toasts.length).toBe(before + 1);

  notice.noteGesture({ isTrusted: true });
  const keptList = document.createElement("ul");
  keptList.setAttribute("save", "");
  notice.onSorted({ detail: { to: keptList } });
  expect(toasts.length).toBe(before + 1);
});

test("a marked element a script adds under an unmarked parent is reported once per parent", () => {
  const list = document.createElement("ul");
  const item = document.createElement("li");
  item.setAttribute("save", "");
  list.append(item);
  warnings.mockClear();

  notice.onRecords([{ type: "childList", addedNodes: [item], target: list }]);
  expect(added("added inside an element that is not marked")).toBe(1);

  const second = document.createElement("li");
  second.setAttribute("save", "");
  list.append(second);
  notice.onRecords([{ type: "childList", addedNodes: [second], target: list }]);
  expect(added("added inside an element that is not marked")).toBe(1);
});

test("a marked element added inside a kept part is not a mistake", () => {
  const list = document.createElement("ul");
  list.setAttribute("save", "");
  const item = document.createElement("li");
  item.setAttribute("save", "");
  list.append(item);
  warnings.mockClear();

  notice.onRecords([{ type: "childList", addedNodes: [item], target: list }]);
  expect(added("added inside an element that is not marked")).toBe(0);
});

test("pointerdown, keydown and dragend count as a person's gesture", () => {
  for (const type of ["pointerdown", "keydown", "dragend"]) {
    const handler = listeners.mock.calls.find(([name]) => name === type)?.[1];
    expect(typeof handler).toBe("function");
    clock += 5000;
    handler({ isTrusted: true });
    const list = document.createElement("ul");
    const before = toasts.length;
    notice.onSorted({ detail: { to: list } });
    expect(toasts.length).toBe(before + 1);
  }
});

test("the first trusted gesture narrows the observer to structure only", () => {
  notice.noteGesture({ isTrusted: true });
  const narrowed = observe.mock.calls.filter(([, options]) => options && options.childList && options.subtree && !options.characterData);
  expect(narrowed.length).toBeGreaterThanOrEqual(1);
});
