/**
 * @jest-environment-options {"url": "file:///tmp/planner/index.html"}
 */
// Bug: somebody types into a downloaded app and presses the link to its next page within two seconds. The save had not
// started, so what they typed was gone, with no word about it.
//
// The page boots through the real loader: the leave asks the core what is not saved yet.

const KEY = "clay:demo:/tmp/planner/index.html";
const kept = new Map();
let full = false;
// jsdom gives a file: page no storage.
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      if (full && key.startsWith(KEY)) throw new DOMException("full", "QuotaExceededError");
      kept.set(key, String(value));
    },
    removeItem: (key) => { kept.delete(key); },
  },
});

const root = document.documentElement;
const text = document.createElement("p");
function leave() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  window.dispatchEvent(new Event("pagehide"));
  return { asked: event.defaultPrevented, stored: kept.get(KEY) ?? null };
}

beforeAll(async () => {
  root.setAttribute("autosave", "");
  root.setAttribute("opens-in", "edit");
  text.textContent = "Tuesday";
  document.body.append(text);
  window.clay = {};
  window.fetch = async () => new Response("", { status: 404 });
  const { boot } = await import("../../src/loader.js");
  await new Promise((resolve) => boot(null, new URLSearchParams("exclude=richclay,source"), resolve));
});

test("a page nobody changed stores nothing", () => {
  expect(window.clay.demo.fromDisk).toBe(true);
  expect(leave()).toEqual({ asked: false, stored: null });
});

test("what was typed a moment ago is stored, or the browser asks first when it has no room", () => {
  text.textContent = "Water them";
  full = true;
  expect(leave()).toEqual({ asked: true, stored: null });
  full = false;
  const { asked, stored } = leave();
  expect([asked, stored]).toEqual([false, expect.stringContaining("Water them")]);
});

test("a page that saves only by hand asks, as it does online", async () => {
  const { setAutosaveActive } = await import("../../src/lib/autosave-state.js");
  setAutosaveActive(false);
  kept.clear();
  expect(leave()).toEqual({ asked: true, stored: null });
});
