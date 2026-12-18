import { jest } from "@jest/globals";
import Mutation from "../../src/lib/mutation.js";
import { startCall, resetAppVersions } from "../../src/lib/app-versions.js";
import { onFileChanged } from "../../src/sync/file-change.js";

// A host says a separate file changed. jsdom fetches nothing, so each test plays the
// browser's part: it fires load or error on the copy ClayJS inserted, and calls
// clay.start with the copy as the calling script the way the bootstrap does.

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DEBOUNCED = 350;
let changes, apps, listening;

const app = (label, log) => (a) => {
  document.addEventListener("click", () => log.push(label), { signal: a.signal });
};

beforeEach(() => {
  resetAppVersions();
  document.head.innerHTML = '<link rel="stylesheet" href="/style.css">';
  document.body.innerHTML = '<script src="/app.js"></script><script src="/lib.js"></script><button>Go</button>';
  window.clay = { Mutation, isEditMode: false };
  changes = [];
  apps = [];
  listening = new AbortController();
  const signal = listening.signal;
  document.addEventListener("clay:file-change", (e) => changes.push(e.detail.kind + " " + e.detail.path), { signal });
  document.addEventListener("clay:app-change", (e) => apps.push(e.detail.kind + " " + e.detail.reason + (e.detail.error ? ": " + e.detail.error.message : "")), { signal });
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  delete globalThis[Symbol.for("clay.runtimeBase")];
  listening.abort();
  jest.restoreAllMocks();
});

async function running(log) {
  await startCall("board", app("v1", log), document.querySelector('script[src="/app.js"]'));
  await wait(0);
}

const copyOf = (path) => document.querySelector(`script[src^="${path}?v="]`);
const click = () => document.querySelector("button").dispatchEvent(new MouseEvent("click", { bubbles: true }));

test("a changed stylesheet reloads in place with the host's stamp", async () => {
  onFileChanged({ kind: "file-changed", path: "/style.css", change: "change", stamp: "17" });
  await wait(DEBOUNCED);
  const links = [...document.querySelectorAll("link")];
  expect(links.map((l) => l.getAttribute("href"))).toEqual(["/style.css", "/style.css?v=17"]);
  expect(links[1].getAttribute("clay-authored-url")).toBe("/style.css");
  expect(changes).toEqual(["reloaded /style.css"]);
});

test("a burst of notices for one file reloads it once", async () => {
  for (const stamp of ["1", "2", "3"]) onFileChanged({ kind: "file-changed", path: "/style.css", change: "change", stamp });
  await wait(DEBOUNCED);
  expect(document.querySelectorAll("link")).toHaveLength(2);
  expect(document.querySelectorAll("link")[1].getAttribute("href")).toBe("/style.css?v=3");
});

test("a changed app file runs again, and its clay.start becomes the next version", async () => {
  const log = [];
  await running(log);
  onFileChanged({ kind: "file-changed", path: "/app.js", change: "change", stamp: "9" });
  await wait(DEBOUNCED);
  const copy = copyOf("/app.js");
  expect(copy).not.toBeNull();
  expect(changes).toEqual(["swapping /app.js"]);
  await startCall("board", app("v2", log), copy);
  await wait(0);
  copy.dispatchEvent(new Event("load"));
  click();
  expect(log).toEqual(["v2"]);
  expect(apps).toContain("swapped file-changed");
});

test("an app file that fails to load keeps the running code", async () => {
  const log = [];
  await running(log);
  onFileChanged({ kind: "file-changed", path: "/app.js", change: "change", stamp: "9" });
  await wait(DEBOUNCED);
  copyOf("/app.js").dispatchEvent(new Event("error"));
  click();
  expect(log).toEqual(["v1"]);
  expect(apps).toContain("kept file-changed: could not load /app.js");
});

test("an app file that throws before calling clay.start keeps the running code", async () => {
  const log = [];
  await running(log);
  onFileChanged({ kind: "file-changed", path: "/app.js", change: "change", stamp: "9" });
  await wait(DEBOUNCED);
  const copy = copyOf("/app.js");
  window.dispatchEvent(new ErrorEvent("error", { message: "x is not defined", filename: copy.src, error: new Error("x is not defined") }));
  click();
  expect(log).toEqual(["v1"]);
  expect(apps).toContain("kept file-changed: x is not defined");
});

test("an error the file throws after calling clay.start does not undo the switch", async () => {
  const log = [];
  await running(log);
  onFileChanged({ kind: "file-changed", path: "/app.js", change: "change", stamp: "9" });
  await wait(DEBOUNCED);
  const copy = copyOf("/app.js");
  const started = startCall("board", app("v2", log), copy);
  window.dispatchEvent(new ErrorEvent("error", { message: "late", filename: copy.src, error: new Error("late") }));
  await started;
  await wait(0);
  click();
  expect(log).toEqual(["v2"]);
  expect(apps).toEqual(["started load", "swapped file-changed"]);
});

test("a file no app owns is reported stale and left alone", async () => {
  const log = [];
  await running(log);
  onFileChanged({ kind: "file-changed", path: "/lib.js", change: "change", stamp: "4" });
  await wait(DEBOUNCED);
  expect(copyOf("/lib.js")).toBeNull();
  expect(changes).toEqual(["stale /lib.js"]);
});

test("a stale file shows the code notice unless a listener cancels the event", async () => {
  onFileChanged({ kind: "file-changed", path: "/lib.js", change: "change", stamp: "4" });
  await wait(DEBOUNCED + 50);
  expect(document.querySelector("[data-clay-code-notice]")).not.toBeNull();
  document.querySelector("[data-clay-code-notice]").remove();
  document.addEventListener("clay:file-change", (e) => e.preventDefault(), { signal: listening.signal });
  onFileChanged({ kind: "file-changed", path: "/lib.js", change: "change", stamp: "5" });
  await wait(DEBOUNCED + 50);
  expect(document.querySelector("[data-clay-code-notice]")).toBeNull();
});

test("a deleted file and a file the page does not use change nothing", async () => {
  onFileChanged({ kind: "file-changed", path: "/style.css", change: "unlink", stamp: "1" });
  onFileChanged({ kind: "file-changed", path: "/other.js", change: "change", stamp: "1" });
  await wait(DEBOUNCED);
  expect(document.querySelectorAll("link")).toHaveLength(1);
  expect(changes).toEqual([]);
});

test("a page with module code reports a changed file it does not load directly as stale", async () => {
  document.body.insertAdjacentHTML("beforeend", '<script type="module">import "./helpers.js";</script>');
  onFileChanged({ kind: "file-changed", path: "/helpers.js", change: "change", stamp: "1" });
  await wait(DEBOUNCED);
  expect(changes).toEqual(["stale /helpers.js"]);
});

test("a changed ClayJS file the loader imported is reported stale, since no tag on the page names it", async () => {
  globalThis[Symbol.for("clay.runtimeBase")] = `${location.origin}/vendor/clayjs`;
  onFileChanged({ kind: "file-changed", path: "/vendor/clayjs/src/page/editor.js", change: "change", stamp: "1" });
  onFileChanged({ kind: "file-changed", path: "/vendor/clayjs-copy/src/page/editor.js", change: "change", stamp: "1" });
  await wait(DEBOUNCED);
  expect(changes).toEqual(["stale /vendor/clayjs/src/page/editor.js"]);
});
