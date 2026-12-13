/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { jest } from "@jest/globals";

class FakeEventSource extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
  }
  close() {}
}

const META = { spec: 1, extensions: ["sync", "conditional"], document: { etag: "E0" } };

const SRC = [
  "<!DOCTYPE html>",
  '<html save="marked">',
  "<head><title>Board</title></head>",
  "<body>",
  '<header id="bar"><span id="chip" class="chip">all</span></header>',
  '<main id="board" save><h3 id="t1">One</h3></main>',
  "</body>",
  "</html>",
].join("\n");

function respond(status, body, type = "application/json") {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    redirected: false,
    type: "basic",
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? type : null) },
    text: async () => text,
  });
}

const saveBodies = () => savePosts.map((body) => String(body));
const savePosts = [];
const relayBodies = () => relayPosts.map((body) => String(body));
const relayPosts = [];

let LiveSync;
let SNAPSHOT_KEY;
let snapshot;
let session;
let save;

beforeAll(async () => {
  window.clayEditMode = true;
  global.EventSource = FakeEventSource;
  window.EventSource = FakeEventSource;
  window.scrollTo = () => {};

  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);

  global.fetch = jest.fn((url, options = {}) => {
    const u = String(url);
    const method = (options.method || "GET").toUpperCase();
    if (u.includes("/_/meta")) return respond(200, META);
    if (method === "POST" && u.includes("/_/save")) {
      savePosts.push(options.body);
      return respond(200, { msg: "Saved", etag: "E1" });
    }
    if (method === "POST" && u.includes("/_/sync")) {
      relayPosts.push(options.body);
      return respond(200, { success: true });
    }
    return respond(200, SRC, "text/html");
  });

  // This host announces `sync`, so the relay body names its bytes by that wire's key.
  ({ WIRE_PROFILES: { spec: { snapshotKey: SNAPSHOT_KEY } } } = await import("../../src/sync/wire-profile.js"));
  const liveSyncModule = await import("../../src/sync/live-sync.js");
  ({ LiveSync } = liveSyncModule);
  liveSyncModule.liveSync.stop();
  snapshot = await import("../../src/core/snapshot.js");
  session = await import("../../src/source/session.js");
  save = await import("../../src/core/save.js");
  await session.start();
  expect(session.installed()).toBe(true);
});

afterAll(() => {
  snapshot.setSaveRenderer(null);
});

test("a kept save relays the bytes the host stored, never the page's chrome", async () => {
  const sync = new LiveSync();
  sync.lane = "live";
  sync._requestFrame = () => null;
  await sync._resolveProfile();
  sync.start("board.html");
  try {
    const chip = document.querySelector("#chip");
    chip.className = "chip on";
    chip.textContent = "mine";
    document.querySelector("#t1").textContent = "Two";

    const result = await save.savePage();
    expect(result.ok).toBe(true);
    expect(saveBodies()).toHaveLength(1);
    expect(relayBodies()).toHaveLength(1);

    const relay = JSON.parse(relayBodies()[0]);
    expect(relay[SNAPSHOT_KEY]).toBe(saveBodies()[0]);
    expect(relay[SNAPSHOT_KEY]).toContain("Two");
    expect(relay[SNAPSHOT_KEY]).not.toContain("mine");
    expect(relay[SNAPSHOT_KEY]).not.toContain("chip on");
    expect("identityMap" in relay).toBe(false);
  } finally {
    sync.stop();
  }
});
