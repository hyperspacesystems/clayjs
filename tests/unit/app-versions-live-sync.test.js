import { jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Mutation from "../../src/lib/mutation.js";
import { startCall, resetAppVersions } from "../../src/lib/app-versions.js";

// clay.start versions through live sync's real merge (_doApplyUpdate), not a test's own
// copy of the bracket: the frame's changed script runs inside the merge, its call waits
// for settleMerge, and the new version handles the next click.

class FakeEventSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
  }
  close() {}
}

const ROOT = new URL("../../", import.meta.url).pathname;
const entry = readFileSync(join(ROOT, "entries/clay.js"), "utf8");
const from = entry.indexOf("if (!clay.start) {");
const end = "      return wait();\n    };\n  }";
const to = entry.indexOf(end, from);
if (from < 0 || to < 0) throw new Error("clay.start block not found in entries/clay.js");
const stub = entry.slice(from, to + end.length);

let LiveSync, save, snapshot, gate;

beforeAll(async () => {
  window.clayEditMode = true;
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};
  const m = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = m);
  m.liveSync.stop();
  save = await import("../../src/core/save.js");
  snapshot = await import("../../src/core/snapshot.js");
  gate = await import("../../src/lib/dirty-gate.js");
});

beforeEach(() => {
  global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 500, statusText: "mock", text: async () => "" }));
  resetAppVersions();
  window.clay = { testMode: true, Mutation, isEditMode: false };
  window.clay.ready = Promise.resolve(window.clay);
  new Function("clay", stub)(window.clay);
  window.clay.__startCall = startCall;
  window.log = [];
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete window.clay;
  jest.restoreAllMocks();
});

const APP = (v) => `<script>clay.start("board", (app) => {
  document.addEventListener("click", (e) => { if (e.target.matches(".go")) log.push("${v}"); }, { signal: app.signal });
});</script>`;

async function cleanTab(body) {
  document.body.innerHTML = body;
  save.setLastSavedContents(snapshot.captureForComparison());
  save.setUnsavedChanges(false);
  await Promise.resolve();
  gate.gateClearIfUnchanged(gate.gateCaptureToken());
  const sync = new LiveSync();
  sync.lane = "live";
  sync._resolveProfile = () => new Promise(() => {});
  sync.start("index.html");
  sync._requestFrame = () => null;
  return sync;
}

const click = () => document.querySelector(".go").dispatchEvent(new MouseEvent("click", { bubbles: true }));
const tick = () => new Promise((r) => setTimeout(r, 5));

test("a frame that changes the app's script swaps the running app inside live sync's merge", async () => {
  const sync = await cleanTab('<button class="go">Go</button>' + APP("v1"));
  await startCall("board", (app) => {
    document.addEventListener("click", (e) => { if (e.target.matches(".go")) log.push("v1"); }, { signal: app.signal });
  }, document.querySelector("script"));
  await tick();
  const events = [];
  document.addEventListener("clay:app-change", (e) => events.push(e.detail.kind), { once: false });
  const applied = [];
  document.addEventListener("clay:sync-applied", () => applied.push(events.slice()), { once: true });
  await sync._doApplyUpdate(sync.lastHtml.replace('log.push("v1")', 'log.push("v2")'), 1, null, null);
  await tick();
  window.log.length = 0;
  click();
  expect(window.log).toEqual(["v2"]);
  expect(applied[0]).toContain("swapped");
  sync.stop();
});
