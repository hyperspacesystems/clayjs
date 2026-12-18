import { jest } from "@jest/globals";
import Mutation from "../../src/lib/mutation.js";
import { startCall, resetAppVersions } from "../../src/lib/app-versions.js";
import { onFileChanged } from "../../src/sync/file-change.js";

// A host says a separate file changed. jsdom fetches nothing, so each test plays the
// browser's part: it fires load or error on the copy ClayJS inserted, and calls
// clay.start with the copy as the calling script the way the bootstrap does.

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DEBOUNCED = 350;
const realFetch = globalThis.fetch;

// Polls until a condition holds, for effects that land after an async step.
async function waitFor(condition, ms = 2000) {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("waitFor: timed out");
    await wait(10);
  }
}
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
  globalThis.fetch = realFetch;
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
  await waitFor(() => changes.length);
  await wait(DEBOUNCED);
  expect(changes).toEqual(["stale /vendor/clayjs/src/page/editor.js"]);
});

test("an app script still reloads in place when ClayJS sits at the site root", async () => {
  globalThis[Symbol.for("clay.runtimeBase")] = location.origin;
  await running([]);
  onFileChanged({ kind: "file-changed", path: "/app.js", change: "change", stamp: "9" });
  await wait(DEBOUNCED);
  expect(copyOf("/app.js")).not.toBeNull();
  expect(changes).toEqual(["swapping /app.js"]);
});

test("a burst of ClayJS file notices makes one check and one notice", async () => {
  globalThis[Symbol.for("clay.runtimeBase")] = `${location.origin}/vendor/clayjs`;
  for (const file of ["m/c-AAAA2222.js", "m/page/editor-BBBB3333.js", "clay.js"]) {
    onFileChanged({ kind: "file-changed", path: `/vendor/clayjs/${file}`, change: "add", stamp: "1" });
  }
  await waitFor(() => changes.length);
  await wait(DEBOUNCED);
  expect(changes).toEqual(["stale /vendor/clayjs/clay.js"]);
});

// A built ClayJS folder as a watch build leaves it: the tab booted the A files, and the
// manifest on disk names the B ones and keeps the A records.
function builtRuntime({ liveCode = "V", plugins = ["live"] } = {}) {
  globalThis[Symbol.for("clay.runtimeBase")] = `${location.origin}/vendor/clayjs`;
  window.clay.plugins = plugins;
  window.clay.editPlugins = plugins;
  window.clay.__runtime = Promise.resolve({
    chunks: true,
    dir: `${location.origin}/vendor/clayjs/m/`,
    manifest: { entries: { "loader.js": "loader-A.js", "plugins/live.js": "plugins/live-A.js", "plugins/page.js": "plugins/page-A.js", "sheet/sheet.js": "sheet/sheet-A.js" } },
    edit: null,
    loadEditHints: null,
    load: async (file) => {
      throw new Error(`${file} is not on this test host`);
    },
  });
  const record = (code, more = {}) => ({ code, imports: [], dynamicImports: [], ...more });
  const next = {
    swap: { "clay:blockeditor": ["plugins/page.js"] },
    plugins: { live: ["plugins/live.js"], blockeditor: ["plugins/page.js"], sheet: ["sheet/sheet.js"] },
    core: [],
    entries: { "loader.js": "loader-B.js", "plugins/live.js": "plugins/live-B.js", "plugins/page.js": "plugins/page-B.js", "sheet/sheet.js": "sheet/sheet-B.js" },
    files: {
      "loader-A.js": record("L", { dynamicImports: ["plugins/live-A.js", "plugins/page-A.js", "sheet/sheet-A.js"] }),
      "loader-B.js": record("L", { dynamicImports: ["plugins/live-B.js", "plugins/page-B.js", "sheet/sheet-B.js"] }),
      "plugins/live-A.js": record("V"),
      "plugins/live-B.js": record(liveCode),
      "plugins/page-A.js": record("P1", { own: "clay:blockeditor" }),
      "plugins/page-B.js": record("P2", { own: "clay:blockeditor" }),
      "sheet/sheet-A.js": record("S1"),
      "sheet/sheet-B.js": record("S2"),
    },
  };
  const calls = [];
  globalThis.fetch = jest.fn(async (url, init) => {
    calls.push([String(url), init?.cache]);
    return { ok: true, json: async () => next };
  });
  return calls;
}

test("a built ClayJS change to code this page does not run shows nothing", async () => {
  const calls = builtRuntime();
  onFileChanged({ kind: "file-changed", path: "/vendor/clayjs/clay.js", change: "change", stamp: "1" });
  await waitFor(() => calls.length);
  await wait(20);
  expect(calls).toEqual([[`${location.origin}/vendor/clayjs/m/manifest.json`, "no-store"]]);
  expect(changes).toEqual([]);
});

test("a built ClayJS change to shared code this page runs asks for a reload", async () => {
  builtRuntime({ liveCode: "V2" });
  onFileChanged({ kind: "file-changed", path: "/vendor/clayjs/clay.js", change: "change", stamp: "1" });
  await waitFor(() => changes.length);
  expect(changes).toEqual(["stale /vendor/clayjs/clay.js"]);
});

// Before any swap lands: lib/runtime-swap.js keeps the files a page runs for the page's life.
test("a Block editor change whose running copy cannot be reached asks for a reload", async () => {
  builtRuntime({ plugins: ["live", "blockeditor"] });
  // The page runs an editor, but its booted file is not there to hand the swap.
  window.clay.blockeditor = {};
  const logged = [];
  const error = jest.spyOn(console, "error").mockImplementation((message) => logged.push(String(message)));
  try {
    onFileChanged({ kind: "file-changed", path: "/vendor/clayjs/clay.js", change: "change", stamp: "1" });
    await waitFor(() => changes.length);
  } finally {
    error.mockRestore();
    delete window.clay.blockeditor;
  }
  expect(changes).toEqual(["stale /vendor/clayjs/clay.js"]);
  expect(logged.join("\n")).toContain("could not load");
});

test("a built Block editor change on a page that runs no Block editor asks for no reload", async () => {
  const calls = builtRuntime({ plugins: ["live", "blockeditor"] });
  onFileChanged({ kind: "file-changed", path: "/vendor/clayjs/clay.js", change: "change", stamp: "1" });
  await waitFor(() => calls.length);
  await wait(20);
  expect(changes).toEqual([]);
});
