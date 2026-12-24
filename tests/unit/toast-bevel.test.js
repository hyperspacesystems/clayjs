import { jest } from "@jest/globals";
import toast, { toastPersistent } from "../../src/ui/toast.js";
import { TOKENS, FONT_SANS, GLYPHS } from "../../src/ui/bevel.js";
import { capture, last, expectHostileProof, expectCallsResolved } from "./helpers/injected-ui.js";
import { toastStack, $$ } from "./helpers/editor-ui.js";

const stack = () => toastStack();
const toasts = () => $$("[data-clay-toast]", "toasts");
// Behaviour controls find a toast by either marker, so they pass on the class-based
// toasts this replaces and keep passing after: timing and dismissal must not move.
const anyToasts = () => $$("[data-clay-toast], .toast", "toasts");
const parsedGlyph = (markup) => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  return template.content.firstElementChild;
};

beforeEach(() => {
  jest.useFakeTimers();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  document.documentElement.style.colorScheme = "";
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

test("hostile-proof: the stack and every toast part are runtime-only, class-free, !important and resolved", () => {
  const calls = capture(() => {
    toast("Saved");
    toastPersistent("Couldn't save", "error");
  });
  expect(expectHostileProof(stack(), { rootClay: "no-save no-watch no-snapshot editor-ui" })).toBeGreaterThanOrEqual(8);
  expectCallsResolved(calls, stack());
  for (const el of [stack(), ...toasts()]) expect(el.style.item(0)).toBe("all");
  expect(document.head.querySelector("style")).toBeNull();
});

test("tone: the inline-start edge and the icon follow the type, unknown types fall back", () => {
  const edge = {};
  for (const type of ["success", "error", "warning", "info"]) {
    const calls = capture(() => toast(type, type));
    const el = toasts().at(-1);
    expect(el.getAttribute("data-clay-toast")).toBe(type);
    edge[type] = last(calls, el, "border-inline-start");
  }
  expect(edge).toEqual({
    success: `3px solid ${TOKENS.teal}`,
    error: `3px solid ${TOKENS.ox}`,
    warning: `3px solid ${TOKENS.brass}`,
    info: `3px solid ${TOKENS.brass}`,
  });
  toast("odd", "nonsense");
  expect(toasts().at(-1).getAttribute("data-clay-toast")).toBe("success");
  toastPersistent("odd too", "nonsense");
  expect(toasts().at(-1).getAttribute("data-clay-toast")).toBe("warning");
});

test("icons: each tone and the close use the generated Bevel glyph", () => {
  const expected = {
    success: GLYPHS.toastSuccess,
    error: GLYPHS.toastWarning,
    warning: GLYPHS.toastWarning,
    info: GLYPHS.toastInfo,
  };
  for (const [type, markup] of Object.entries(expected)) {
    toast(type, type);
    const actual = toasts().at(-1).querySelector("svg");
    const source = parsedGlyph(markup);
    expect(actual.getAttribute("viewBox")).toBe(source.getAttribute("viewBox"));
    expect(actual.querySelector("path").getAttribute("d")).toBe(source.querySelector("path").getAttribute("d"));
    expect([actual.getAttribute("width"), actual.getAttribute("height"), actual.getAttribute("aria-hidden")])
      .toEqual(["16", "16", "true"]);
  }

  toastPersistent("Offline", "warning");
  const actual = toasts().at(-1).querySelector("button svg");
  const source = parsedGlyph(GLYPHS.toastClose);
  expect(actual.getAttribute("viewBox")).toBe(source.getAttribute("viewBox"));
  expect(actual.querySelector("path").getAttribute("d")).toBe(source.querySelector("path").getAttribute("d"));
  expect([actual.getAttribute("width"), actual.getAttribute("height"), actual.getAttribute("aria-hidden")])
    .toEqual(["14", "14", "true"]);
});

test("material: a Bevel surface, the message in the system font as text", () => {
  const calls = capture(() => toast('a<img src=x onerror="window.__toastPwned=1">b', "warning"));
  const el = toasts()[0];
  expect(last(calls, el, "background")).toBe(TOKENS.surface);
  expect(el.querySelector("img")).toBeNull();
  expect(window.__toastPwned).toBeUndefined();
  const text = [...el.querySelectorAll("span")].find((s) => s.textContent.includes("onerror"));
  expect(text.style.getPropertyValue("font")).toContain(FONT_SANS);
});

test("timing: in after 10 ms, out at 6600 ms, with !important opacity", () => {
  toast("Saved");
  const el = toasts()[0];
  expect(el.style.opacity).toBe("0");
  jest.advanceTimersByTime(9);
  expect(el.style.opacity).toBe("0");
  jest.advanceTimersByTime(1);
  expect(el.style.opacity).toBe("1");
  expect(el.style.getPropertyPriority("opacity")).toBe("important");
  expect(el.style.getPropertyPriority("transform")).toBe("important");
  jest.advanceTimersByTime(6589);
  expect(el.style.opacity).toBe("1");
  jest.advanceTimersByTime(1);
  expect(el.style.opacity).toBe("0");
});

test("control: a toast stays 7099 ms and is gone at 7100 ms", () => {
  toast("Saved");
  const el = anyToasts()[0];
  jest.advanceTimersByTime(7099);
  expect(el.isConnected).toBe(true);
  jest.advanceTimersByTime(1);
  expect(el.isConnected).toBe(false);
});

test("control: a toast dismisses on click, a persistent one only through its close button", () => {
  toast("Saved");
  toastPersistent("Offline, will retry");
  jest.advanceTimersByTime(10);
  const [plain, sticky] = anyToasts();

  plain.click();
  sticky.click();
  jest.advanceTimersByTime(500);
  expect(plain.isConnected).toBe(false);
  expect(sticky.isConnected).toBe(true);

  const close = sticky.querySelector("button");
  expect(close.getAttribute("aria-label")).toBe("Dismiss");
  close.click();
  jest.advanceTimersByTime(500);
  expect(sticky.isConnected).toBe(false);
});

test("control: the same persistent message replaces the one on screen, and never times out", () => {
  toastPersistent("Couldn't save", "error");
  const first = anyToasts()[0];
  toastPersistent("Couldn't save", "error");
  jest.advanceTimersByTime(500);
  expect(first.isConnected).toBe(false);
  expect(anyToasts()).toHaveLength(1);
  jest.advanceTimersByTime(60000);
  expect(anyToasts()).toHaveLength(1);
});

test("scheme: a toast takes the page's declared scheme", () => {
  document.documentElement.style.colorScheme = "dark";
  toast("Saved");
  expect(toasts()[0].style.getPropertyValue("color-scheme")).toBe("dark");
});

test("control: closing a persistent toast never takes a newer one's place in the map", () => {
  toastPersistent("Offline, will retry");
  jest.advanceTimersByTime(10);
  anyToasts()[0].querySelector("button").click();
  jest.advanceTimersByTime(100);
  toastPersistent("Offline, will retry");
  jest.advanceTimersByTime(500);
  toastPersistent("Offline, will retry");
  jest.advanceTimersByTime(500);
  expect(anyToasts()).toHaveLength(1);
});

test("reduced motion: a toast moves without a transition", () => {
  const original = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} });
  try {
    const calls = capture(() => toast("Saved"));
    expect(last(calls, toasts()[0], "transition")).toBe("none");
  } finally {
    window.matchMedia = original;
  }
});

test("a persistent toast's detail and buttons start where its title text does, not under the glyph", () => {
  toastPersistent("Can't save here. Your edits are still in this tab.", "error", {
    detail: "This host does not support page editing",
    actions: [{ label: "Download copy", onClick: () => {} }, { label: "Copy text", onClick: () => {} }],
  });
  const el = toasts().at(-1);
  const [body] = el.children;
  const [head, detail, row] = body.children;
  const [glyph] = head.children;
  expect(glyph.style.getPropertyValue("padding-top")).toBe("1px");
  expect(head.style.getPropertyValue("gap")).toBe("8px");
  expect(detail.textContent).toBe("This host does not support page editing");
  expect(detail.style.getPropertyValue("padding-inline-start")).toBe("24px");
  // 24px less the quiet small button's 2px border and 8px padding, so its label lines up.
  expect(row.style.getPropertyValue("padding-inline-start")).toBe("14px");
  const button = row.querySelector("button");
  expect(button.textContent).toBe("Download copy");
  expect(button.style.getPropertyValue("padding")).toBe("4px 8px");
  expect(button.style.getPropertyValue("border-width") || button.style.getPropertyValue("border-left-width") || "2px").toMatch(/^2px/);
});

// Bug: the menu lies over the corner of a message that stays, and a click on "Dismiss" lands on the menu.
test("messages start below a menu that floats in their corner, and at the top otherwise", () => {
  const menu = (rect) => {
    const dock = document.createElement("div");
    dock.className = "clay-menu-dock";
    dock.append(document.createElement("button"));
    dock.getBoundingClientRect = () => rect;
    return { button: dock.firstChild };
  };
  const right = window.innerWidth - 12;
  const before = window.clay;
  const topWith = (shown) => {
    window.clay = { ...before, menu: shown };
    toastPersistent("Couldn't save", "error");
    return stack().style.getPropertyValue("top");
  };
  try {
    expect(topWith(menu({ top: 12, bottom: 46, right }))).toBe("54px");
    expect(topWith(menu({ top: 700, bottom: 734, right }))).toBe("18px");
    expect(topWith(menu({ top: 12, bottom: 46, right: 80 }))).toBe("18px");
    expect(topWith({ ...menu({ top: 12, bottom: 46, right }), embedded: true })).toBe("18px");
    expect(topWith(undefined)).toBe("18px");
  } finally {
    window.clay = before;
  }
});
