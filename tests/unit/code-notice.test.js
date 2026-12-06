import { jest } from "@jest/globals";
import { COPY, onAppChange, onFileChange, reloader, timing, resetCodeNotice } from "../../src/core/code-notice.js";

// The bar a person sees when code could not switch in place, and the reload a hidden tab
// does instead. jsdom cannot navigate, so reloader.reload is a spy.

const bar = () => document.querySelector("[data-clay-code-notice]");
const visible = () => !!bar() && bar().style.display !== "none";
const button = (label) => [...bar().querySelectorAll("button")].find((b) => b.textContent === label);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const setHidden = (hidden) => Object.defineProperty(document, "hidden", { value: hidden, configurable: true });

let reload;
beforeEach(() => {
  resetCodeNotice();
  document.body.innerHTML = "";
  sessionStorage.clear();
  setHidden(false);
  timing.quietMs = 10;
  window.clay = { hasUnsavedChanges: () => false };
  reload = jest.spyOn(reloader, "reload").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

test("new code that failed: the bar says so, shows the error, and offers Reload and Dismiss", async () => {
  await onAppChange({ name: "board", kind: "kept", error: { message: "boom in v3" } });
  expect(visible()).toBe(true);
  expect(bar().textContent).toContain(COPY.failed.title);
  expect(bar().textContent).toContain("boom in v3");
  expect([...bar().querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Reload", "Dismiss"]);
  expect(bar().getAttribute("role")).toBe("alert");
  expect(bar().getAttribute("clay")).toContain("no-save");
});

test("fixed code for the same app takes the bar away", async () => {
  await onAppChange({ name: "board", kind: "kept", error: { message: "boom" } });
  await onAppChange({ name: "board", kind: "swapped" });
  expect(visible()).toBe(false);
});

test("a less serious change does not cover a failure", async () => {
  await onAppChange({ name: "board", kind: "failed", error: { message: "both failed" } });
  await onFileChange({ path: "/a.css", kind: "stale" });
  expect(bar().textContent).toContain(COPY.nothing.title);
});

test("Reload on a page with nothing unsaved reloads at once", async () => {
  await onAppChange({ name: "legacy", kind: "stale" });
  button("Reload").click();
  await wait(0);
  expect(reload).toHaveBeenCalledTimes(1);
});

test("Reload saves first, and a save that cannot finish refuses the reload and says why", async () => {
  const flush = jest.fn().mockRejectedValue(new Error("This document has a conflict to resolve."));
  window.clay = { hasUnsavedChanges: () => true, save: { flush } };
  await onAppChange({ name: "legacy", kind: "stale" });
  button("Reload").click();
  await wait(0);
  expect(flush).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  expect(bar().textContent).toContain(COPY.blocked.title);
  expect(bar().textContent).toContain("conflict to resolve");
  button("Dismiss").click();
  expect(bar().textContent).toContain(COPY.stale.title);
});

test("Reload reloads once the save finished", async () => {
  const flush = jest.fn().mockResolvedValue({ state: "saved" });
  window.clay = { hasUnsavedChanges: () => true, save: { flush } };
  await onFileChange({ path: "/lib.js", kind: "stale" });
  button("Reload").click();
  await wait(0);
  expect(reload).toHaveBeenCalledTimes(1);
});

test("a hidden tab with nothing unsaved reloads after a quiet moment, once per 30 seconds", async () => {
  setHidden(true);
  await onAppChange({ name: "legacy", kind: "stale" });
  await wait(30);
  expect(reload).toHaveBeenCalledTimes(1);
  await onFileChange({ path: "/lib.js", kind: "stale" });
  await wait(30);
  expect(reload).toHaveBeenCalledTimes(1);
});

test("a hidden tab holding unsaved work does not reload", async () => {
  setHidden(true);
  window.clay = { hasUnsavedChanges: () => true };
  await onAppChange({ name: "legacy", kind: "stale" });
  await wait(30);
  expect(reload).not.toHaveBeenCalled();
});

test("a hidden tab keeps the previous code when the new code failed", async () => {
  setHidden(true);
  await onAppChange({ name: "board", kind: "kept", error: { message: "boom" } });
  await wait(30);
  expect(reload).not.toHaveBeenCalled();
});

test("a tab shown again before the quiet moment ends does not reload", async () => {
  setHidden(true);
  await onAppChange({ name: "legacy", kind: "stale" });
  setHidden(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(30);
  expect(reload).not.toHaveBeenCalled();
});
