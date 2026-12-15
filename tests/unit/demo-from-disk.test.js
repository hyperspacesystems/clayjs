/**
 * @jest-environment-options {"url": "file:///tmp/app.html"}
 */
import { jest } from "@jest/globals";

// Scenario: a page opened from disk keeps its edits in this browser, and the file can
// change under that copy (an agent rewrites it). A copy made against an older file moves
// aside for the person to download instead of covering the new file.

const KEY = "clay:demo:/tmp/app.html";
const OLD_BODY = '<body><p id="x">old</p></body>';

// jsdom gives a file: page an opaque origin and no storage, so the browser's store is a
// plain map here.
const store = new Map();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  writable: true,
  value: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
    clear: () => { store.clear(); },
  },
});

function setFileTime(value) {
  Object.defineProperty(document, "lastModified", { configurable: true, get: () => value });
}

async function load({ base = undefined } = {}) {
  jest.resetModules();
  localStorage.clear();
  document.body.innerHTML = '<p id="x">new</p>';
  localStorage.setItem(KEY, OLD_BODY);
  if (base !== undefined) localStorage.setItem(KEY + ":base", base);
  setFileTime("01/02/2020 10:00:00");
  globalThis.Response ??= class { constructor(body, { status = 200 } = {}) { this.body = body; this.status = status; } };
  window.fetch = async () => new Response("", { status: 404 });
  const mod = await import("../../src/plugins/demo.js");
  await mod.ready;
  return mod.demo;
}

test("a file that changed on disk wins, and the older browser copy moves aside", async () => {
  const demo = await load({ base: "01/01/2020 10:00:00" });
  expect(document.body.textContent).not.toContain("old");
  expect(localStorage.getItem(KEY + ":earlier")).toBe(OLD_BODY);
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(demo.movedAside()).toBe(true);
  expect(demo.hasEarlier()).toBe(true);
});

test("a copy made against this file restores over the page", async () => {
  const demo = await load({ base: "01/02/2020 10:00:00" });
  expect(document.body.textContent).toContain("old");
  expect(localStorage.getItem(KEY + ":earlier")).toBeNull();
  expect(demo.movedAside()).toBe(false);
});

test("a copy with no recorded file time restores over the page", async () => {
  const demo = await load();
  expect(document.body.textContent).toContain("old");
  expect(localStorage.getItem(KEY + ":earlier")).toBeNull();
  expect(demo.movedAside()).toBe(false);
});
