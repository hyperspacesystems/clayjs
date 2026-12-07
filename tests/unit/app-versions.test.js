import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Mutation from "../../src/lib/mutation.js";
import { effect } from "../../src/lib/effect.js";
import { onSnapshot, captureSnapshot } from "../../src/core/snapshot.js";
import { startCall, beginMerge, settleMerge, resetAppVersions, appVersionOptions } from "../../src/lib/app-versions.js";
import { HyperMorph } from "../../src/vendor/hyper-morph.vendor.js";

// clay.start's version registry through the real merge engine: each scenario merges a
// changed copy of the page, the way live sync does, and checks which version of the
// app's code handles a click afterwards. The bootstrap's clay.start comes from
// entries/clay.js, so a call reaches the registry with document.currentScript.

const ROOT = new URL("../../", import.meta.url).pathname;
const src = readFileSync(join(ROOT, "entries/clay.js"), "utf8");
const from = src.indexOf("if (!clay.start) {");
const end = "      return wait();\n    };\n  }";
const to = src.indexOf(end, from);
if (from < 0 || to < 0) throw new Error("clay.start block not found in entries/clay.js");
const stub = src.slice(from, to + end.length);

const page = (body) => `<!doctype html><html><head></head><body>${body}</body></html>`;
const APP = (v, cls, extra = "") => `<script>clay.start("board", (app) => {
  const bar = app.editorUI(document.createElement("div"));
  bar.className = "bar"; bar.textContent = "toolbar ${v}";
  const input = document.createElement("input"); input.id = "filter"; bar.append(input);
  document.body.prepend(bar);
  app.memory.starts = (app.memory.starts || 0) + 1;
  document.addEventListener("click", (e) => {
    if (e.target.matches(".${cls}")) log.push("${v} handled ." + e.target.className);
  }, { signal: app.signal });
  clay.effect(() => { log.push("effect ${v}"); });
  clay.onSnapshot(() => { log.push("snapshot ${v}"); });
  ${extra}
});</script>`;
const ASYNC_BAD = (v) => `<script>clay.start("board", async (app) => {
  const bar = app.editorUI(document.createElement("div")); bar.className = "bar"; bar.textContent = "toolbar ${v}";
  document.body.prepend(bar);
  document.addEventListener("click", () => log.push("${v} async click"), { signal: app.signal });
  await null;
  throw new Error("late boom");
});</script>`;
const LEGACY = (v) => `<script>clay.start("legacy", () => {
  document.addEventListener("click", (e) => { if (e.target.matches(".l")) log.push("legacy ${v} click"); });
});</script>`;
const UNNAMED = (tag, v) => `<script data-tag="${tag}">clay.start((app) => {
  log.push("unnamed ${tag} ${v} started v#" + app.version);
  document.addEventListener("click", () => {}, { signal: app.signal });
});</script>`;
const TOPCONST = (v) => `<script>const LABEL = "${v}"; clay.start("top", (app) => { log.push("top " + LABEL + " started"); app.signal; });</script>`;
const markup = (cls) => `<button class="${cls}">Go</button><button class="l">L</button>`;

const tick = () => new Promise((r) => setTimeout(r, 5));
const events = [];
const log = () => window.log;
const bars = () => [...document.querySelectorAll(".bar")].map((b) => b.textContent);
const click = (sel) => document.querySelector(sel)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
const clear = () => { window.log.length = 0; events.length = 0; };

// during(): runs while the merge waits for new external scripts, where a browser would
// load and run them (jsdom fetches nothing).
async function merge(html, during) {
  Mutation.pause();
  try {
    beginMerge();
    let report;
    try {
      const pending = HyperMorph.mergeDocument({ live: document, remote: html, ignore: (el) => el.nodeType === 1 && el.matches('[clay~="editor-ui"]') });
      if (during) await during();
      report = await pending;
    } catch (err) {
      settleMerge(null);
      throw err;
    }
    settleMerge(report);
    document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  } finally {
    Mutation.resume();
  }
  await tick();
}

let cur;
const errors = [];
const onError = (e) => { e.preventDefault(); errors.push(e.message); };

beforeAll(async () => {
  window.log = [];
  window.clay = { Mutation, effect, onSnapshot, isEditMode: false, ready: Promise.resolve() };
  window.clay.ready = Promise.resolve(window.clay);
  new Function("clay", stub)(window.clay);
  window.clay.__startCall = startCall;
  window.addEventListener("error", onError);
  document.addEventListener("clay:app-change", (e) => events.push(e.detail.kind + " " + (e.detail.name || "(unnamed)") + (e.detail.error ? ": " + e.detail.error.message : "")));
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  cur = page(markup("go") + APP("v1", "go") + LEGACY("v1") + UNNAMED("first", "a") + UNNAMED("second", "a") + TOPCONST("one"));
  await merge(cur);
});

afterAll(() => {
  window.removeEventListener("error", onError);
  resetAppVersions();
  jest.restoreAllMocks();
});

test("the first load starts each app once", () => {
  expect(bars()).toEqual(["toolbar v1"]);
  expect(log().filter((l) => l === "effect v1")).toHaveLength(1);
  expect(events.filter((e) => e.startsWith("started"))).toHaveLength(4);
});

test("renaming a button in markup and script swaps the app: one handler, one toolbar", async () => {
  clear();
  cur = page(markup("run") + APP("v2", "run") + LEGACY("v1") + UNNAMED("first", "a") + UNNAMED("second", "a") + TOPCONST("one"));
  await merge(cur);
  window.log.length = 0;
  click(".run");
  expect(log()).toEqual(["v2 handled .run"]);
  expect(bars()).toEqual(["toolbar v2"]);
  expect(events).toContain("swapped board");
});

test("the old version's effect and save hook stopped with it", async () => {
  window.log.length = 0;
  document.dispatchEvent(new CustomEvent("clay:sync-applied"));
  await tick();
  captureSnapshot();
  expect(log()).toEqual(["effect v2", "snapshot v2"]);
});

test("new code that throws while starting: the previous code runs again", async () => {
  clear();
  cur = page(markup("run") + APP("v3", "run", 'throw new Error("boom in v3");') + LEGACY("v1") + UNNAMED("first", "a") + UNNAMED("second", "a") + TOPCONST("one"));
  await merge(cur);
  window.log.length = 0;
  click(".run");
  expect(log()).toEqual(["v2 handled .run"]);
  expect(bars()).toEqual(["toolbar v2"]);
  expect(events).toContain("kept board: boom in v3");
});

test("fixed code after a failure swaps in", async () => {
  clear();
  cur = page(markup("run") + APP("v4", "run") + LEGACY("v1") + UNNAMED("first", "a") + UNNAMED("second", "a") + TOPCONST("one"));
  await merge(cur);
  window.log.length = 0;
  click(".run");
  expect(log()).toEqual(["v4 handled .run"]);
  expect(bars()).toEqual(["toolbar v4"]);
});

test("a change to the second of two unnamed starts restarts nothing, as on a fresh load", async () => {
  clear();
  cur = cur.replace(UNNAMED("second", "a"), UNNAMED("second", "b"));
  await merge(cur);
  expect(log().some((l) => l.startsWith("unnamed"))).toBe(false);
  expect(events.some((e) => e.startsWith("swapped (unnamed)"))).toBe(false);
});

test("a change to the first unnamed start swaps the unnamed app", async () => {
  clear();
  cur = cur.replace(UNNAMED("first", "a"), UNNAMED("first", "b"));
  await merge(cur);
  expect(log().some((l) => l.startsWith("unnamed first b started"))).toBe(true);
});

test("a changed script that repeats a top-level const never runs: the old version stays, with the browser's message", async () => {
  clear();
  cur = cur.replace(TOPCONST("one"), TOPCONST("two"));
  await merge(cur);
  expect(events.some((e) => e.startsWith("kept top") && /already been declared/.test(e))).toBe(true);
});

test("an app that never used app is not swapped: its old handler runs once, and it is reported stale", async () => {
  clear();
  cur = cur.replace(LEGACY("v1"), LEGACY("v2"));
  await merge(cur);
  window.log.length = 0;
  click(".l");
  expect(log()).toEqual(["legacy v1 click"]);
  expect(events).toContain("stale legacy");
});

test("a swap waits while focus is in the old version's editor UI, then runs when it leaves", async () => {
  clear();
  const input = document.querySelector("#filter");
  input.focus();
  cur = cur.replace(APP("v4", "run"), APP("v5", "run"));
  await merge(cur);
  expect(bars()).toEqual(["toolbar v4"]);
  expect(events).not.toContain("swapped board");
  input.blur();
  await tick();
  await tick();
  expect(bars()).toEqual(["toolbar v5"]);
  expect(events).toContain("swapped board");
});

test("after the longest wait, the swap runs and moves focus and value to the same control", async () => {
  clear();
  appVersionOptions.waitMs = 30;
  const input = document.querySelector("#filter");
  input.focus();
  input.value = "urgent";
  cur = cur.replace(APP("v5", "run"), APP("v5b", "run"));
  await merge(cur);
  expect(bars()).toEqual(["toolbar v5"]);
  await new Promise((r) => setTimeout(r, 60));
  appVersionOptions.waitMs = 10000;
  expect(bars()).toEqual(["toolbar v5b"]);
  expect(document.activeElement.id).toBe("filter");
  expect(document.activeElement.value).toBe("urgent");
  document.activeElement.blur();
});

test("an async start that rejects later: the previous code runs again", async () => {
  clear();
  cur = cur.replace(APP("v5b", "run"), ASYNC_BAD("v6"));
  await merge(cur);
  await tick();
  window.log.length = 0;
  click(".run");
  expect(log()).toEqual(["v5b handled .run"]);
  expect(bars()).toEqual(["toolbar v5b"]);
  expect(events).toContain("kept board: late boom");
});

test("a removed script stops its app: listener and toolbar gone", async () => {
  clear();
  cur = cur.replace(ASYNC_BAD("v6"), "");
  await merge(cur);
  window.log.length = 0;
  click(".run");
  expect(log()).toEqual([]);
  expect(bars()).toEqual([]);
  expect(events).toContain("stopped board");
});

test("a script put back starts fresh", async () => {
  clear();
  cur = cur.replace("</body>", APP("v7", "run") + "</body>");
  await merge(cur);
  window.log.length = 0;
  click(".run");
  expect(log()).toEqual(["v7 handled .run"]);
  expect(bars()).toHaveLength(1);
});

test("a markup-only change restarts nothing", async () => {
  clear();
  await merge(cur.replace('<button class="l">L</button>', '<button class="l">L!</button>'));
  expect(events).toEqual([]);
});

test("a second merge while a swap waits keeps the app, and the swap runs when focus leaves", async () => {
  clear();
  const input = document.querySelector("#filter");
  input.focus();
  cur = cur.replace(APP("v7", "run"), APP("v8", "run"));
  await merge(cur);
  expect(bars()).toEqual(["toolbar v7"]);
  await merge(cur.replace('<button class="l">L</button>', '<button class="l">L2</button>'));
  expect(bars()).toEqual(["toolbar v7"]);
  expect(events).not.toContain("stopped board");
  input.blur();
  await tick();
  await tick();
  expect(bars()).toEqual(["toolbar v8"]);
  window.log.length = 0;
  click(".run");
  expect(log()).toEqual(["v8 handled .run"]);
});

const CRASHY = (v, body) => `<script>clay.start("crashy", (app) => { ${body}; log.push("crashy ${v} started"); app.signal; }).catch(() => {});</script>`;

test("an app that throws on its first start is not running, so its fix starts fresh", async () => {
  clear();
  cur = cur.replace("</body>", CRASHY("a", 'throw new Error("first boom")') + "</body>");
  await merge(cur);
  cur = cur.replace(CRASHY("a", 'throw new Error("first boom")'), CRASHY("b", ""));
  await merge(cur);
  expect(log()).toContain("crashy b started");
  expect(events).toContain("started crashy");
  expect(events).not.toContain("stale crashy");
});

const fire = (selector, type) => document.querySelector(selector).dispatchEvent(new Event(type));

test("a changed external script that fails to load keeps the running app", async () => {
  clear();
  cur = cur.replace("</body>", '<script src="/ext.js"></script></body>');
  await merge(cur, async () => {
    const original = document.querySelector('script[src="/ext.js"]');
    startCall("ext", (app) => {
      document.addEventListener("click", () => log().push("ext v1"), { signal: app.signal });
    }, original);
    fire('script[src="/ext.js"]', "load");
  });
  cur = cur.replace('<script src="/ext.js"></script>', '<script src="/ext.js?v=2"></script>');
  await merge(cur, () => fire('script[src="/ext.js?v=2"]', "error"));
  window.log.length = 0;
  click(".run");
  expect(log()).toContain("ext v1");
  expect(events).toContain("kept ext: could not load /ext.js?v=2");
});

test("a changed external script that loads and calls clay.start swaps the app", async () => {
  clear();
  cur = cur.replace('<script src="/ext.js?v=2"></script>', '<script src="/ext.js?v=3"></script>');
  await merge(cur, () => {
    startCall("ext", (app) => {
      document.addEventListener("click", () => log().push("ext v3"), { signal: app.signal });
    }, document.querySelector('script[src="/ext.js?v=3"]'));
    fire('script[src="/ext.js?v=3"]', "load");
  });
  window.log.length = 0;
  click(".run");
  expect(log().filter((l) => l.startsWith("ext"))).toEqual(["ext v3"]);
  expect(events).toContain("swapped ext");
});

test("a right-click whose pointer never comes up does not hold the next swap", async () => {
  clear();
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  document.body.dispatchEvent(new Event("contextmenu", { bubbles: true }));
  cur = cur.replace(APP("v8", "run"), APP("v9", "run"));
  await merge(cur);
  expect(bars()).toEqual(["toolbar v9"]);
  window.log.length = 0;
  click(".run");
  expect(log().filter((l) => l.includes("handled"))).toEqual(["v9 handled .run"]);
});

test("a merge that fails after taking out an app's script leaves the app running", async () => {
  clear();
  const script = [...document.querySelectorAll("script")].find((s) => s.textContent.includes("toolbar v9"));
  const { parentNode, nextSibling } = script;
  beginMerge();
  script.remove();
  settleMerge(null);
  parentNode.insertBefore(script, nextSibling);
  window.log.length = 0;
  click(".run");
  expect(log().filter((l) => l.includes("handled"))).toEqual(["v9 handled .run"]);
  expect(bars()).toEqual(["toolbar v9"]);
  expect(events).not.toContain("stopped board");
});
