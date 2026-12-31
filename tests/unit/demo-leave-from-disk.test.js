/**
 * @jest-environment-options {"url": "file:///tmp/planner/index.html"}
 */
// Bug: somebody types into a downloaded app and presses the link to its next page within two seconds. The save had not
// started, so what they typed was gone, with no word about it.
//
// The page boots through the real loader: the leave asks the core what is not saved yet. The tests follow one visit.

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

const FROM_LAST_WEEK = '<body><p id="day">Friday</p><p id="clock"></p></body>';
const put = (id, words) => { document.getElementById(id).textContent = words; };
function leave() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  window.dispatchEvent(new Event("pagehide"));
  return { asked: event.defaultPrevented, stored: kept.get(KEY) ?? null };
}
let saveModule, setAutosaveActive;

beforeAll(async () => {
  document.documentElement.setAttribute("autosave", "");
  document.documentElement.setAttribute("opens-in", "edit");
  document.body.innerHTML = '<p id="day">Tuesday</p><p id="clock"></p>';
  kept.set(KEY, FROM_LAST_WEEK);
  window.clay = {};
  window.fetch = async () => new Response("", { status: 404 });
  // The page keeps starting until a test says that it has come to rest.
  const { bootPhase } = await import("../../src/core/boot-phase.js");
  Object.defineProperty(bootPhase, "holdSettle", { get: () => true, set() {} });
  const { boot } = await import("../../src/loader.js");
  await new Promise((resolve) => boot(null, new URLSearchParams("exclude=richclay,source"), resolve));
  saveModule = await import("../../src/core/save.js");
  ({ setAutosaveActive } = await import("../../src/lib/autosave-state.js"));
});

test("what the page's own script does while it starts is not stored as somebody's work", () => {
  expect(document.getElementById("day").textContent).toBe("Friday");
  put("clock", "12:01");
  expect(leave()).toEqual({ asked: false, stored: FROM_LAST_WEEK });
  put("clock", "");
});

test("words typed while the page still starts are stored, also when what this browser keeps arrives after them", () => {
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  put("day", "Sunday");
  saveModule.startFromKeptCopy();
  expect(leave()).toEqual({ asked: false, stored: expect.stringContaining("Sunday") });
  put("day", "Friday");
  leave();
  kept.set(KEY, FROM_LAST_WEEK);
});

test("a page that saves only by hand asks about new work, not about what this browser gave back", () => {
  setAutosaveActive(false);
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  saveModule.releaseBootSettle();
  expect(leave()).toEqual({ asked: false, stored: FROM_LAST_WEEK });
  put("day", "Water them");
  expect(leave()).toEqual({ asked: true, stored: FROM_LAST_WEEK });
  setAutosaveActive(true);
});

test("what was typed a moment ago is stored, or the browser asks first when it has no room", () => {
  full = true;
  expect(leave()).toEqual({ asked: true, stored: FROM_LAST_WEEK });
  full = false;
  const { asked, stored } = leave();
  expect([asked, stored]).toEqual([false, expect.stringContaining("Water them")]);
});

test("a tab that has nothing new leaves alone what another tab stored since", () => {
  kept.set(KEY, "from the other tab");
  expect(leave()).toEqual({ asked: false, stored: "from the other tab" });
});

test("an app whose own code fails on the way out asks before the work is lost", async () => {
  const { onSnapshot } = await import("../../src/core/snapshot.js");
  put("day", "Prune the roses");
  const off = onSnapshot((clone) => { clone.querySelector("#day").remove(); throw new Error("the app's own bug"); });
  const { asked } = leave();
  off?.();
  expect(asked).toBe(true);
});

test("starting over is not undone by the reload it starts", () => {
  try { window.clay.demo.reset(); } catch {}
  expect(leave()).toEqual({ asked: false, stored: null });
});
