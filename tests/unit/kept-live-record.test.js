/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://example.com/board.html"}
 */

import { jest } from "@jest/globals";

const changed = jest.fn();
let checkpointDeps = null;
await jest.unstable_mockModule("../../src/live/checkpoint.js", () => ({
  CHECKPOINT_MS: 8000,
  RETRY_MS: 1000,
  createCheckpoints: (deps) => {
    checkpointDeps = deps;
    return { changed, flushing: false, deadline: null, soon: jest.fn(), flush: jest.fn(), within: jest.fn() };
  },
}));

const META = { spec: 1, extensions: ["sync", "conditional"], document: { etag: "E0" } };
const OLD = '{"cards":{}}';
const SRC = [
  "<!DOCTYPE html>",
  '<html save="marked" autosave>',
  "<head><title>Board</title></head>",
  "<body>",
  '<header id="bar"><span id="chip">all</span></header>',
  '<main id="board" save><h3 id="t1">One</h3></main>',
  `<script type="application/json" merge="board" clay="live">${OLD}</script>`,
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
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? type : name.toLowerCase() === "etag" ? "E1" : null) },
    text: async () => text,
  });
}

const saveBodies = [];

let snapshot;
let save;
let live;
let pageMaybeDirty;

beforeAll(async () => {
  window.clayEditMode = true;
  window.scrollTo = () => {};
  const parsed = new DOMParser().parseFromString(SRC, "text/html");
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);

  global.fetch = jest.fn((url, options = {}) => {
    const u = String(url);
    const method = (options.method || "GET").toUpperCase();
    if (u.includes("/_/meta")) return respond(200, META);
    if (method === "POST" && u.includes("/_/save")) {
      saveBodies.push(String(options.body));
      return respond(200, { msg: "Saved", etag: "E1" }, "application/json");
    }
    if (method === "GET") return respond(200, SRC, "text/html");
    return respond(200, { msg: "Saved" });
  });

  jest.useFakeTimers();
  snapshot = await import("../../src/core/snapshot.js");
  const session = await import("../../src/source/session.js");
  save = await import("../../src/core/save.js");
  await session.start();
  expect(session.installed()).toBe(true);
  ({ pageMaybeDirty } = await import("../../src/lib/dirty-gate.js"));
  ({ live } = await import("../../src/plugins/live.js"));
  await jest.advanceTimersByTimeAsync(0);
  save.resetLastSaved?.();
});

afterAll(() => {
  jest.useRealTimers();
  snapshot.setSaveRenderer(null);
});

const compare = () => snapshot.captureForComparisonAndDirty({ flushUndo: false }).forComparison;

test("a kept file keeps its store in file mode where a tab lane could open", async () => {
  class FakeChannel {
    close() {}
    addEventListener() {}
    removeEventListener() {}
    postMessage() {}
  }
  const locks = { request: jest.fn(() => Promise.resolve()) };
  global.BroadcastChannel = FakeChannel;
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  document.body.insertAdjacentHTML("beforeend", '<script type="application/json" merge="lane" clay="live">{"n":0}</script>');
  try {
    const { localLaneSupported } = await import("../../src/live/local-lane.js");
    expect(localLaneSupported()).toBe(true);
    const store = live("lane");
    await jest.advanceTimersByTimeAsync(50);
    expect(store.status.mode).toBe("file");
    expect(locks.request).not.toHaveBeenCalled();
  } finally {
    document.querySelector('script[merge="lane"]').remove();
    // Give the refusal back: the next session asks for its lane again.
    const { liveWriterParticipant } = await import("../../src/plugins/live.js");
    liveWriterParticipant().prepare().dispose();
    delete global.BroadcastChannel;
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  }
});

test("a kept file without autosave waits for the person's save", async () => {
  const board = live("board");
  changed.mockClear();
  saveBodies.length = 0;
  board.update((d) => { d.cards.c1 = { title: "manual" }; });
  expect(pageMaybeDirty()).toBe(true);
  expect(changed).not.toHaveBeenCalled();

  await jest.advanceTimersByTimeAsync(9000);
  expect(saveBodies).toHaveLength(0);

  const saved = await save.savePageForce();
  expect(saved).not.toBeNull();
  expect(saveBodies).toHaveLength(1);
  expect(saveBodies[0]).toContain('"manual"');
});

test("a peer frame that finds the DOM unchanged leaves a kept store's write unsaved", async () => {
  const { gateCaptureToken, gateClearIfUnchanged } = await import("../../src/lib/dirty-gate.js");
  const board = live("board");
  saveBodies.length = 0;
  board.update((d) => { d.cards.c9 = { title: "mine" }; });
  expect(pageMaybeDirty()).toBe(true);

  gateClearIfUnchanged(gateCaptureToken());
  document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: {} }));
  expect(pageMaybeDirty()).toBe(true);

  save.savePage();
  await jest.advanceTimersByTimeAsync(100);
  expect(saveBodies).toHaveLength(1);
  expect(saveBodies[0]).toContain('"mine"');
  await jest.advanceTimersByTimeAsync(0);
  expect(pageMaybeDirty()).toBe(false);
});

test("a kept file without autosave does not save its store on a hide or a close", async () => {
  const board = live("board");
  saveBodies.length = 0;
  board.update((d) => { d.cards.c2 = { title: "hidden" }; });
  expect(pageMaybeDirty()).toBe(true);
  expect(compare()).toContain('"c2"');

  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  try {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    await jest.advanceTimersByTimeAsync(0);
    expect(checkpointDeps.needsSave()).toBe(false);
    expect(saveBodies).toHaveLength(0);
    expect(pageMaybeDirty()).toBe(true);
  } finally {
    delete document.visibilityState;
    window.dispatchEvent(new Event("pageshow"));
    // The person's own save writes it, and the next case starts clean.
    await save.savePageForce();
    saveBodies.length = 0;
  }
});

test("a store write in a kept file with autosave is unsaved and saves through the autosave", async () => {
  await import("../../src/core/autosave.js");
  const board = live("board");
  expect(pageMaybeDirty()).toBe(false);

  const before = compare();
  board.update((d) => { d.cards.c1 = { title: "x" }; });
  expect(pageMaybeDirty()).toBe(true);
  const after = compare();
  expect(after).not.toBe(before);
  expect(after).toContain('"c1"');

  expect(changed).not.toHaveBeenCalled();
  saveBodies.length = 0;
  await jest.advanceTimersByTimeAsync(1600);
  await jest.advanceTimersByTimeAsync(2000);
  expect(saveBodies).toHaveLength(1);
  expect(saveBodies[0]).toContain('"c1"');

  const landed = compare();
  expect(compare()).toBe(landed);
  expect(landed).toContain('"c1"');

  await jest.advanceTimersByTimeAsync(8000);
  expect(saveBodies).toHaveLength(1);
});

test("a file without save=marked still saves the store by checkpoint", async () => {
  document.documentElement.removeAttribute("save");
  document.body.insertAdjacentHTML("beforeend", '<script type="application/json" merge="plain" clay="live">{"n":0}</script>');
  try {
    live("plain");
    await jest.advanceTimersByTimeAsync(3000);
    changed.mockClear();
    saveBodies.length = 0;
    live("plain").set("n", 1);
    expect(changed).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(10000);
    expect(saveBodies).toHaveLength(0);
  } finally {
    document.querySelector('script[merge="plain"]').remove();
    document.documentElement.setAttribute("save", "marked");
  }
});

test("a hand-formatted store tag reads clean once the store opens", async () => {
  document.body.insertAdjacentHTML("beforeend", '<script type="application/json" merge="fmt" clay="live">\n  {"cards": {}}\n</script>');
  try {
    const unopened = snapshot.captureForComparisonAndDirty({ flushUndo: false }).forComparison;
    live("fmt");
    const opened = snapshot.captureForComparisonAndDirty({ flushUndo: false }).forComparison;
    expect(opened).toBe(unopened);
  } finally {
    document.querySelector('script[merge="fmt"]').remove();
  }
});

test("a peer's store frame leaves a clean kept tab with nothing unsaved", async () => {
  const gate = await import("../../src/lib/dirty-gate.js");
  const { bytesUnsaved } = await import("../../src/core/unsaved-warning.js");
  document.body.insertAdjacentHTML("beforeend", '<script type="application/json" merge="peer" clay="live">{"n":0}</script>');
  try {
    const peer = live("peer");
    await jest.advanceTimersByTimeAsync(20);
    gate.gateClearIfUnchanged(gate.gateTokenNow());
    expect(gate.pageMaybeDirty()).toBe(false);
    const { forComparison, forDirty } = snapshot.captureForComparisonAndDirty({ flushUndo: false });
    save.setLastSavedBaselines(forComparison, forDirty);

    const frame = '<!DOCTYPE html><html save="marked"><head><title>Board</title></head><body><script type="application/json" merge="peer" clay="live">{"n":1}</script></body></html>';
    document.dispatchEvent(new CustomEvent("clay:sync-applied", { detail: { html: frame } }));
    expect(peer.toJSON().n).toBe(1);
    expect(gate.pageMaybeDirty()).toBe(false);
    expect(bytesUnsaved()).toBe(false);
  } finally {
    document.querySelector('script[merge="peer"]').remove();
  }
});

test("a whole-list write warns once per path, and a keyed object does not", () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const board = live("board");
    board.update((d) => { d.items = [{ id: 1 }]; });
    board.update((d) => { d.items = [{ id: 1 }, { id: 2 }]; });
    board.update((d) => { d.byId = { a: { id: 1 } }; });
    const listWarnings = warn.mock.calls.filter(([message]) => String(message).includes("was written whole"));
    expect(listWarnings).toHaveLength(1);
  } finally {
    warn.mockRestore();
  }
});

test("a file without the mode opens the tab lane", async () => {
  class FakeChannel {
    close() {}
    addEventListener() {}
    removeEventListener() {}
    postMessage() {}
  }
  const locks = { request: jest.fn(() => Promise.resolve()) };
  global.BroadcastChannel = FakeChannel;
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  document.documentElement.removeAttribute("save");
  let lease = null;
  try {
    const { liveWriterParticipant } = await import("../../src/plugins/live.js");
    const participant = liveWriterParticipant();
    // The kept file's own stores left a lane request behind; give it back, then ask again.
    participant.prepare().dispose();
    lease = participant.prepare();
    await jest.advanceTimersByTimeAsync(50);
    expect(locks.request).toHaveBeenCalled();
  } finally {
    lease?.dispose();
    document.documentElement.setAttribute("save", "marked");
    delete global.BroadcastChannel;
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  }
});
