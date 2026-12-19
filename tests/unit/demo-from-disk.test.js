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

const LIVE_TAG = '<script type="application/json" merge="blockeditor" clay="live">';

async function load({ base = undefined, live = undefined } = {}) {
  jest.resetModules();
  localStorage.clear();
  document.head.innerHTML = `${LIVE_TAG}{"from":"file"}</script>`;
  document.body.innerHTML = '<p id="x">new</p>';
  localStorage.setItem(KEY, OLD_BODY);
  if (live !== undefined) localStorage.setItem(KEY + ":live", live);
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

// A Block editor page keeps its whole page in a live tag in the head, which the body alone
// does not hold: the browser's copy carries it, and it goes back before any plugin reads it.
const headTag = () => document.head.querySelector('script[merge="blockeditor"]').textContent;

test("a copy restores the page's head live tag with its body", async () => {
  await load({ live: JSON.stringify({ blockeditor: '{"from":"browser"}' }) });
  expect(headTag()).toBe('{"from":"browser"}');
  expect(document.body.textContent).toContain("old");
});

test("a copy moved aside takes its head live tag with it, and the file's tag stays", async () => {
  const live = JSON.stringify({ blockeditor: '{"from":"browser"}' });
  await load({ base: "01/01/2020 10:00:00", live });
  expect(headTag()).toBe('{"from":"file"}');
  expect(localStorage.getItem(KEY + ":earlier:live")).toBe(live);
  expect(localStorage.getItem(KEY + ":live")).toBeNull();
});

test("a save stores the capture's head live tag beside its body", async () => {
  await load();
  const capture = document.implementation.createHTMLDocument("");
  capture.head.innerHTML = `${LIVE_TAG}{"from":"save"}</script>`;
  capture.body.innerHTML = '<p id="x">saved</p>';
  document.dispatchEvent(new CustomEvent("clay:snapshot-ready", { detail: { documentElement: capture.documentElement } }));
  const response = await window.fetch("/_/save", { method: "POST", body: "" });
  expect(response.status).toBe(200);
  expect(localStorage.getItem(KEY)).toContain("saved");
  expect(JSON.parse(localStorage.getItem(KEY + ":live"))).toEqual({ blockeditor: '{"from":"save"}' });
});
